#!/usr/bin/env python3
"""
SmartPower ETL: MariaDB (or phpMyAdmin .sql/.sql.gz dump) -> PostgreSQL 17.

Supports two read-only input modes:
  1. Direct MariaDB connection (--source mariadb)
  2. phpMyAdmin SQL dump file  (--source sql --file smartpower.sql[.gz])

Features:
  - Idempotent per-table migration tracked in `etl_migration_runs`
  - Unpivots wide eMMYYYY (U1, U2) and fMMYYYY (DAMKAR, KOMPOS, WORKSHOP, ENGINEERING, ADMIN)
    tables into normalized `meter_readings` rows
  - Handles schema drift observed between f062024 and f122025 (Date/Time types & ADMIN:TOT_PWR_DM)
  - Streams into PostgreSQL via COPY FROM STDIN -> staging temp table -> ON CONFLICT DO NOTHING
  - Populates `meter_latest` with the newest non-empty snapshot per meter
  - Migrates `users` with `password_is_legacy = TRUE` for zero-reset lazy bcrypt upgrade
"""

from __future__ import annotations

import argparse
import gzip
import io
import os
import re
import sys
import time
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo

import psycopg

TZ = ZoneInfo("Asia/Jakarta")

LEVEL_LABELS = {
    2: "Admin",
    3: "DH Produksi",
    4: "DH Engineering",
    5: "DH Packaging",
    6: "DH Utility",
    7: "User",
}

TARGET_METRIC_COLS = [
    "e_del", "kwh", "pwr", "e_del_acc", "i_cap",
    "v_rs", "v_st", "v_tr", "v_rn", "v_sn", "v_tn", "v_lavg",
    "i_r", "i_s", "i_t", "i_avg", "i_ub", "v_ubll", "v_ubln",
    "frq", "tamb1",
    "reactive_var", "pf", "imkwh", "exkwh", "tot_pwr_dmd", "kvar", "imkvar", "exkvar",
    "ipv1", "ipv2", "ipv3", "ipv4", "ipv5", "ipv6",
]

COPY_COLS = ["meter_code", "recorded_at", "legacy_id", "source_table"] + TARGET_METRIC_COLS

# Maps legacy column suffix -> normalized PostgreSQL column
SUFFIX_MAP = {
    "E_DEL": "e_del",
    "KWH": "kwh",
    "PWR": "pwr",
    "E_DEL_ACC": "e_del_acc",
    "I_CAP": "i_cap",
    "V_RS": "v_rs",
    "V_ST": "v_st",
    "V_TR": "v_tr",
    "V_RN": "v_rn",
    "V_SN": "v_sn",
    "V_TN": "v_tn",
    "V_LAVG": "v_lavg",
    "I_R": "i_r",
    "I_S": "i_s",
    "I_T": "i_t",
    "I_AVG": "i_avg",
    "I_UB": "i_ub",
    "V_UBLL": "v_ubll",
    "V_UBLN": "v_ubln",
    "FRQ": "frq",
    "Tamb1": "tamb1",
    "TAMB1": "tamb1",
    "VAR": "reactive_var",
    "PF": "pf",
    "IMKWH": "imkwh",
    "EXKWH": "exkwh",
    "TOT_PWR_DMD": "tot_pwr_dmd",
    "TOT_PWR_DM": "tot_pwr_dmd",  # Schema drift in f122025
    "KVAR": "kvar",
    "IMKVAR": "imkvar",
    "EXKVAR": "exkvar",
    "IPV1": "ipv1",
    "IPV2": "ipv2",
    "IPV3": "ipv3",
    "IPV4": "ipv4",
    "IPV5": "ipv5",
    "IPV6": "ipv6",
}

SERIES_METERS = {
    "e": ["U1", "U2"],
    "f": ["DAMKAR", "KOMPOS", "WORKSHOP", "ENGINEERING", "ADMIN"],
}

TABLE_PATTERN = re.compile(r"^([ef])(\d{6})$")


def parse_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip()
    if not s or s.upper() in ("NULL", "NAN", "INF", "-INF"):
        return None
    # Handle occasional comma decimal in early 2020/2021 test rows
    if "," in s and "." not in s:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def parse_recorded_at(date_val: Any, time_val: Any) -> Optional[datetime]:
    if date_val is None or time_val is None:
        return None
    d_str = str(date_val).strip()
    t_str = str(time_val).strip()
    if not d_str or not t_str:
        return None

    # Handle YYYYMMDD or YYYY-MM-DD
    d_clean = d_str.replace("-", "").replace("/", "")
    if len(d_clean) != 8 or not d_clean.isdigit():
        return None

    # Handle HH:mm:ss or HH:mm:ss.ffffff
    t_main = t_str.split(".")[0]
    parts = t_main.split(":")
    if len(parts) != 3:
        return None
    try:
        dt = datetime(
            int(d_clean[0:4]),
            int(d_clean[4:6]),
            int(d_clean[6:8]),
            int(parts[0]),
            int(parts[1]),
            int(parts[2]),
            tzinfo=TZ,
        )
        return dt
    except ValueError:
        return None


def parse_legacy_id(val: Any) -> Optional[int]:
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    try:
        return int(s)
    except ValueError:
        return None


def build_meter_column_mapping(columns: Sequence[str], series: str) -> Dict[str, List[Tuple[int, str]]]:
    """Return {meter_code: [(col_idx, pg_col_name), ...]} for a monthly table."""
    allowed = set(SERIES_METERS[series])
    mapping: Dict[str, List[Tuple[int, str]]] = {m: [] for m in SERIES_METERS[series]}
    for idx, col in enumerate(columns):
        if ":" not in col:
            continue
        prefix, suffix = col.split(":", 1)
        if prefix in allowed and suffix in SUFFIX_MAP:
            mapping[prefix].append((idx, SUFFIX_MAP[suffix]))
    return mapping


def copy_rows_to_postgres(
    pg_conn: psycopg.Connection,
    table_name: str,
    series: str,
    columns: Sequence[str],
    rows_iter: Iterable[Sequence[Any]],
    batch_size: int = 20_000,
) -> Tuple[int, int, int, Optional[datetime], Optional[datetime]]:
    col_lower = {c.lower(): i for i, c in enumerate(columns)}
    id_idx = col_lower.get("id")
    date_idx = col_lower.get("date")
    time_idx = col_lower.get("time")
    if date_idx is None or time_idx is None:
        raise ValueError(f"Table {table_name} missing Date/Time columns: {columns}")

    meter_map = build_meter_column_mapping(columns, series)

    rows_read = 0
    rows_inserted = 0
    rows_skipped = 0
    min_dt: Optional[datetime] = None
    max_dt: Optional[datetime] = None

    with pg_conn.cursor() as cur:
        cur.execute(
            """
            CREATE TEMP TABLE IF NOT EXISTS _stg_meter_readings (
                LIKE meter_readings INCLUDING DEFAULTS
            ) ON COMMIT PRESERVE ROWS;
            ALTER TABLE _stg_meter_readings DROP COLUMN IF EXISTS id;
            TRUNCATE _stg_meter_readings;
            """
        )
    pg_conn.commit()

    def flush_stage() -> int:
        with pg_conn.cursor() as cur:
            cur.execute(
                f"""
                INSERT INTO meter_readings ({", ".join(COPY_COLS)})
                SELECT {", ".join(COPY_COLS)} FROM _stg_meter_readings
                ON CONFLICT (meter_code, recorded_at) DO NOTHING;
                """
            )
            inserted = cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
            cur.execute("TRUNCATE _stg_meter_readings;")
        pg_conn.commit()
        return inserted

    copy_sql = f"COPY _stg_meter_readings ({', '.join(COPY_COLS)}) FROM STDIN"
    metric_idx_map = {name: i for i, name in enumerate(TARGET_METRIC_COLS)}

    buf_count = 0
    copy_cm = pg_conn.cursor().copy(copy_sql)
    copy_stream = copy_cm.__enter__()
    exited = False
    try:
        for row in rows_iter:
            rows_read += 1
            rec_at = parse_recorded_at(row[date_idx], row[time_idx])
            if rec_at is None:
                rows_skipped += 1
                continue

            if min_dt is None or rec_at < min_dt:
                min_dt = rec_at
            if max_dt is None or rec_at > max_dt:
                max_dt = rec_at

            leg_id = parse_legacy_id(row[id_idx]) if id_idx is not None else None

            for meter_code, col_pairs in meter_map.items():
                if not col_pairs:
                    continue
                vals: List[Any] = [None] * len(TARGET_METRIC_COLS)
                has_any_value = False
                for src_idx, pg_col in col_pairs:
                    num = parse_float(row[src_idx])
                    if num is not None:
                        vals[metric_idx_map[pg_col]] = num
                        has_any_value = True
                if not has_any_value:
                    continue

                copy_stream.write_row([meter_code, rec_at, leg_id, table_name] + vals)
                buf_count += 1

            if buf_count >= batch_size:
                copy_cm.__exit__(None, None, None)
                exited = True
                rows_inserted += flush_stage()
                buf_count = 0
                copy_cm = pg_conn.cursor().copy(copy_sql)
                copy_stream = copy_cm.__enter__()
                exited = False
    except BaseException as exc:
        if not exited:
            copy_cm.__exit__(type(exc), exc, exc.__traceback__)
            exited = True
        raise
    finally:
        if not exited:
            copy_cm.__exit__(None, None, None)

    if buf_count > 0:
        rows_inserted += flush_stage()

    return rows_read, rows_inserted, rows_skipped, min_dt, max_dt


def migrate_users(pg_conn: psycopg.Connection, columns: Sequence[str], rows: Iterable[Sequence[Any]]) -> int:
    col_lower = {c.lower(): i for i, c in enumerate(columns)}
    inserted = 0
    with pg_conn.cursor() as cur:
        for r in rows:
            leg_id = int(r[col_lower["id"]]) if col_lower.get("id") is not None else None
            nama = str(r[col_lower["nama"]]).strip()
            username = str(r[col_lower["username"]]).strip()
            password = str(r[col_lower["password"]])
            try:
                lvl = int(str(r[col_lower["level"]]).strip())
            except Exception:
                lvl = 7
            foto = str(r[col_lower["foto"]]).strip() if col_lower.get("foto") is not None else ""
            last_msg = int(r[col_lower["last_msg"]] or 0) if col_lower.get("last_msg") is not None else 0
            jabatan = str(r[col_lower["jabatan"]]).strip() if col_lower.get("jabatan") is not None else ""
            label = LEVEL_LABELS.get(lvl, "User")

            cur.execute(
                """
                INSERT INTO users (legacy_id, nama, username, password_hash, password_is_legacy, level, level_label, foto, last_msg, jabatan)
                VALUES (%s, %s, %s, %s, TRUE, %s, %s, %s, %s, %s)
                ON CONFLICT (username) DO UPDATE SET
                    legacy_id = COALESCE(users.legacy_id, EXCLUDED.legacy_id),
                    nama = EXCLUDED.nama,
                    level = EXCLUDED.level,
                    level_label = EXCLUDED.level_label,
                    foto = EXCLUDED.foto,
                    last_msg = EXCLUDED.last_msg,
                    jabatan = EXCLUDED.jabatan,
                    updated_at = NOW();
                """,
                (leg_id, nama, username, password, lvl, label, foto, last_msg, jabatan),
            )
            inserted += 1
    pg_conn.commit()
    return inserted


def refresh_meter_latest(pg_conn: psycopg.Connection) -> None:
    metric_assigns = ", ".join(f"{c} = COALESCE(src.{c}, meter_latest.{c})" for c in TARGET_METRIC_COLS)
    with pg_conn.cursor() as cur:
        cur.execute(
            f"""
            UPDATE meter_latest
            SET
                updated_at = NOW(),
                last_payload_at = src.recorded_at,
                {metric_assigns}
            FROM (
                SELECT DISTINCT ON (meter_code) *
                FROM meter_readings
                ORDER BY meter_code, recorded_at DESC
            ) src
            WHERE meter_latest.meter_code = src.meter_code
              AND (meter_latest.last_payload_at IS NULL OR src.recorded_at >= meter_latest.last_payload_at);
            """
        )
    pg_conn.commit()


# ---------------------------------------------------------------------------
# Mode 1: Direct MariaDB Streaming
# ---------------------------------------------------------------------------
def run_mariadb_etl(args: argparse.Namespace, pg_conn: psycopg.Connection) -> None:
    import pymysql

    m_conn = pymysql.connect(
        host=args.mysql_host,
        port=args.mysql_port,
        user=args.mysql_user,
        password=args.mysql_password,
        database=args.mysql_db,
        charset="utf8mb4",
        connect_timeout=10,
    )
    try:
        with m_conn.cursor() as cur:
            cur.execute("SHOW TABLES;")
            all_tables = [r[0] for r in cur.fetchall()]

        if "user" in all_tables:
            with m_conn.cursor() as cur:
                cur.execute("SELECT * FROM `user`;")
                cols = [d[0] for d in cur.description]
                rows = cur.fetchall()
            cnt = migrate_users(pg_conn, cols, rows)
            print(f"[user] migrated/updated {cnt} users")

        monthly_tables = []
        for t in sorted(all_tables):
            m = TABLE_PATTERN.match(t)
            if m:
                monthly_tables.append((t, m.group(1)))

        if args.limit_tables:
            monthly_tables = monthly_tables[: args.limit_tables]

        for tbl, series in monthly_tables:
            if not args.force and is_table_completed(pg_conn, tbl):
                print(f"[{tbl}] already completed, skipping (use --force to re-run)")
                continue

            mark_run_start(pg_conn, args.mysql_db, tbl, series)
            t0 = time.time()
            try:
                ss_conn = pymysql.connect(
                    host=args.mysql_host,
                    port=args.mysql_port,
                    user=args.mysql_user,
                    password=args.mysql_password,
                    database=args.mysql_db,
                    charset="utf8mb4",
                    cursorclass=pymysql.cursors.SSCursor,
                )
                try:
                    with ss_conn.cursor() as cur:
                        cur.execute(f"SELECT * FROM `{tbl}`;")
                        cols = [d[0] for d in cur.description]
                        r_read, r_ins, r_skip, min_dt, max_dt = copy_rows_to_postgres(
                            pg_conn, tbl, series, cols, cur, batch_size=args.batch_size
                        )
                finally:
                    ss_conn.close()

                mark_run_done(pg_conn, tbl, r_read, r_ins, r_skip, min_dt, max_dt)
                dt = time.time() - t0
                print(f"[{tbl}] read={r_read:,} inserted={r_ins:,} skipped={r_skip:,} ({dt:.1f}s)")
            except Exception as exc:
                pg_conn.rollback()
                mark_run_failed(pg_conn, tbl, str(exc))
                print(f"[{tbl}] FAILED: {exc}", file=sys.stderr)
                raise
    finally:
        m_conn.close()


# ---------------------------------------------------------------------------
# Mode 2: phpMyAdmin .sql / .sql.gz Dump Parser
# ---------------------------------------------------------------------------
INSERT_HEADER_RE = re.compile(
    r"^INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-zA-Z0-9_]+)`?\s*\(([^)]+)\)\s*VALUES\s*(.*)$",
    re.IGNORECASE | re.DOTALL,
)


def parse_sql_values_block(values_sql: str) -> Iterable[List[Optional[str]]]:
    """Streaming tuple parser for phpMyAdmin extended INSERT VALUES (...),(...);"""
    n = len(values_sql)
    i = 0
    while i < n:
        ch = values_sql[i]
        if ch in " \t\r\n,;":
            i += 1
            continue
        if ch != "(":
            i += 1
            continue
        i += 1
        row: List[Optional[str]] = []
        while i < n:
            while i < n and values_sql[i] in " \t\r\n":
                i += 1
            if i >= n:
                break
            if values_sql[i] == "'":
                i += 1
                buf = []
                while i < n:
                    c = values_sql[i]
                    if c == "\\":
                        i += 1
                        if i < n:
                            esc = values_sql[i]
                            buf.append({"n": "\n", "r": "\r", "t": "\t", "0": "\0"}.get(esc, esc))
                            i += 1
                    elif c == "'":
                        if i + 1 < n and values_sql[i + 1] == "'":
                            buf.append("'")
                            i += 2
                        else:
                            i += 1
                            break
                    else:
                        buf.append(c)
                        i += 1
                row.append("".join(buf))
            else:
                start = i
                while i < n and values_sql[i] not in ",)":
                    i += 1
                token = values_sql[start:i].strip()
                row.append(None if token.upper() == "NULL" else token)

            while i < n and values_sql[i] in " \t\r\n":
                i += 1
            if i < n and values_sql[i] == ",":
                i += 1
                continue
            if i < n and values_sql[i] == ")":
                i += 1
                break
        yield row


def iter_sql_statements(fp: io.TextIOBase) -> Iterable[str]:
    buf: List[str] = []
    in_quote = False
    escape = False
    for line in fp:
        stripped = line.lstrip()
        if not buf and (not stripped or stripped.startswith("--") or stripped.startswith("/*")):
            continue
        buf.append(line)
        for c in line:
            if escape:
                escape = False
                continue
            if in_quote:
                if c == "\\":
                    escape = True
                elif c == "'":
                    in_quote = False
            else:
                if c == "'":
                    in_quote = True
                elif c == ";":
                    stmt = "".join(buf).strip()
                    buf.clear()
                    yield stmt
                    break
        else:
            continue
        if buf:
            # Handle trailing characters after semicolon on same line
            pass


def run_sql_dump_etl(args: argparse.Namespace, pg_conn: psycopg.Connection) -> None:
    path = args.file
    if not path or not os.path.exists(path):
        raise FileNotFoundError(f"SQL dump file not found: {path}")

    opener = gzip.open if path.endswith(".gz") else open
    table_stats: Dict[str, Tuple[int, int, int]] = {}

    with opener(path, "rt", encoding="utf-8", errors="replace") as fp:
        for stmt in iter_sql_statements(fp):
            if not stmt.upper().startswith("INSERT"):
                continue
            m = INSERT_HEADER_RE.match(stmt)
            if not m:
                continue
            tbl = m.group(1)
            cols = [c.strip().strip("`") for c in m.group(2).split(",")]
            vals_sql = m.group(3)

            if tbl == "user":
                cnt = migrate_users(pg_conn, cols, parse_sql_values_block(vals_sql))
                print(f"[user] migrated/updated {cnt} users")
                continue

            tm = TABLE_PATTERN.match(tbl)
            if not tm:
                continue
            series = tm.group(1)
            mark_run_start(pg_conn, "sql_dump", tbl, series)
            r_read, r_ins, r_skip, min_dt, max_dt = copy_rows_to_postgres(
                pg_conn, tbl, series, cols, parse_sql_values_block(vals_sql), batch_size=args.batch_size
            )
            prev = table_stats.get(tbl, (0, 0, 0))
            table_stats[tbl] = (prev[0] + r_read, prev[1] + r_ins, prev[2] + r_skip)
            mark_run_done(pg_conn, tbl, *table_stats[tbl], min_dt, max_dt)
            print(f"[{tbl}] chunk read={r_read:,} inserted={r_ins:,} skipped={r_skip:,}")


def is_table_completed(pg_conn: psycopg.Connection, tbl: str) -> bool:
    with pg_conn.cursor() as cur:
        cur.execute("SELECT status FROM etl_migration_runs WHERE source_table = %s", (tbl,))
        row = cur.fetchone()
        return row is not None and row[0] == "completed"


def mark_run_start(pg_conn: psycopg.Connection, src_db: str, tbl: str, series: str) -> None:
    with pg_conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO etl_migration_runs (source_database, source_table, series_type, status, started_at, error_message)
            VALUES (%s, %s, %s, 'running', NOW(), NULL)
            ON CONFLICT (source_table) DO UPDATE SET
                status = 'running',
                started_at = NOW(),
                error_message = NULL;
            """,
            (src_db, tbl, series),
        )
    pg_conn.commit()


def mark_run_done(
    pg_conn: psycopg.Connection,
    tbl: str,
    r_read: int,
    r_ins: int,
    r_skip: int,
    min_dt: Optional[datetime],
    max_dt: Optional[datetime],
) -> None:
    with pg_conn.cursor() as cur:
        cur.execute(
            """
            UPDATE etl_migration_runs
            SET rows_read = %s,
                rows_inserted = %s,
                rows_skipped = %s,
                min_recorded_at = COALESCE(LEAST(min_recorded_at, %s), %s),
                max_recorded_at = COALESCE(GREATEST(max_recorded_at, %s), %s),
                status = 'completed',
                finished_at = NOW()
            WHERE source_table = %s;
            """,
            (r_read, r_ins, r_skip, min_dt, min_dt, max_dt, max_dt, tbl),
        )
    pg_conn.commit()


def mark_run_failed(pg_conn: psycopg.Connection, tbl: str, err: str) -> None:
    with pg_conn.cursor() as cur:
        cur.execute(
            """
            UPDATE etl_migration_runs
            SET status = 'failed',
                error_message = %s,
                finished_at = NOW()
            WHERE source_table = %s;
            """,
            (err[:2000], tbl),
        )
    pg_conn.commit()


def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate SmartPower data from MariaDB or SQL dump to PostgreSQL")
    parser.add_argument("--source", choices=["mariadb", "sql"], required=True)
    parser.add_argument("--file", help="Path to .sql or .sql.gz dump when --source sql")
    parser.add_argument("--mysql-host", default=os.getenv("MYSQL_HOST", "10.8.140.120"))
    parser.add_argument("--mysql-port", type=int, default=int(os.getenv("MYSQL_PORT", "3306")))
    parser.add_argument("--mysql-user", default=os.getenv("MYSQL_USER", "smartpower_ro"))
    parser.add_argument("--mysql-password", default=os.getenv("MYSQL_PASSWORD", ""))
    parser.add_argument("--mysql-db", default=os.getenv("MYSQL_DB", "smartpower"))
    parser.add_argument(
        "--pg-dsn",
        default=os.getenv("PG_DSN", "postgresql://smartpower:smartpower_dev_change_me@127.0.0.1:5432/smartpower"),
    )
    parser.add_argument("--batch-size", type=int, default=20_000)
    parser.add_argument("--limit-tables", type=int, default=0, help="Optional limit of monthly tables for dry-run")
    parser.add_argument("--force", action="store_true", help="Re-run tables already marked completed")
    args = parser.parse_args()

    t_start = time.time()
    with psycopg.connect(args.pg_dsn) as pg_conn:
        if args.source == "mariadb":
            run_mariadb_etl(args, pg_conn)
        else:
            run_sql_dump_etl(args, pg_conn)

        print("Refreshing meter_latest from newest historical readings...")
        refresh_meter_latest(pg_conn)

    print(f"Done in {time.time() - t_start:.1f}s.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
