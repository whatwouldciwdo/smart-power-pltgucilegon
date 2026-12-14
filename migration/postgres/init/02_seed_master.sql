-- =============================================================================
-- SmartPower (PLTS Cilegon PGU) - Seed Master Buildings & Meters
-- =============================================================================

INSERT INTO buildings (slug, name, legacy_dir, image_path, plts_capacity_kwp, display_order) VALUES
    ('gedung-engineering', 'Gedung Engineering',      'Ged1',     'img/gedung1.jpg', 6.2,  1),
    ('gedung-gasena',      'Gedung Gasena',           'Ged2',     'img/gedung2.jpg', NULL, 2),
    ('damkar',             'Fire Truck Station',      'damkar',   'img/DAMKAR.jpg',  36.3, 3),
    ('rumah-kompos',       'Rumah Kompos',            'compos',   'img/KOMPOS.jpg',  1.5,  4),
    ('gedung-h2-plant',    'Gedung H2 Plant',         'workshop', 'img/WS.jpg',      23.0, 5),
    ('gedung-admin',       'Gedung Admin',            'admin',    'img/ADMIN.jpg',   5.6,  6)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO meters (code, building_id, name, meter_type, legacy_series, legacy_histori_id, legacy_dev_endpoints, installed_capacity_kwp, pv_string_count) VALUES
    ('U1',          (SELECT id FROM buildings WHERE slug = 'gedung-engineering'), 'kWh Meter Eksisting Gedung Engineering', 'existing', 'e', 'u',  ARRAY['Dev/Dev1.php'],                    NULL, 0),
    ('U2',          (SELECT id FROM buildings WHERE slug = 'gedung-gasena'),      'kWh Meter Eksisting Gedung Gasena',      'existing', 'e', 'u2', ARRAY['Dev/Dev2.php'],                    NULL, 0),
    ('DAMKAR',      (SELECT id FROM buildings WHERE slug = 'damkar'),             'kWh Meter PLTS Gedung Fire Truck',       'plts',     'f', 's1', ARRAY['Dev/Dev3.php'],                    36.3, 6),
    ('KOMPOS',      (SELECT id FROM buildings WHERE slug = 'rumah-kompos'),       'kWh Meter PLTS Rumah Kompos',            'plts',     'f', 's2', ARRAY['Dev/Dev4.php', 'Dev/Dev8.php'],    1.5,  1),
    ('WORKSHOP',    (SELECT id FROM buildings WHERE slug = 'gedung-h2-plant'),    'kWh Meter PLTS Gedung H2 Plant',         'plts',     'f', 's3', ARRAY['Dev/Dev5.php', 'Dev/Dev10.php'],   23.0, 3),
    ('ENGINEERING', (SELECT id FROM buildings WHERE slug = 'gedung-engineering'), 'kWh Meter PLTS Gedung Engineering',      'plts',     'f', 's4', ARRAY['Dev/Dev6.php'],                    6.2,  2),
    ('ADMIN',       (SELECT id FROM buildings WHERE slug = 'gedung-admin'),       'kWh Meter PLTS Gedung Admin',            'plts',     'f', 's5', ARRAY['Dev/Dev7111.php', 'Dev/Dev944.php'], 5.6, 2)
ON CONFLICT (code) DO NOTHING;

-- Pre-create empty meter_latest rows so dashboard queries immediately have all 7 meters
INSERT INTO meter_latest (meter_code)
SELECT code FROM meters
ON CONFLICT (meter_code) DO NOTHING;
