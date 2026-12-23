import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { apiFetch, useTelemetrySocket } from './api';
import { Layout } from './components/Layout';
import { BuildingDetailPage } from './pages/BuildingDetailPage';
import { BuildingsIndexPage } from './pages/BuildingsIndexPage';
import { DashboardPage } from './pages/DashboardPage';
import { DataCenterApiPage } from './pages/DataCenterApiPage';
import { FusionSolarPage } from './pages/FusionSolarPage';
import { HistoryPage } from './pages/HistoryPage';
import { ISolarCloudPage } from './pages/ISolarCloudPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import { UsersPage } from './pages/UsersPage';
import type { DashboardPayload, User } from './types';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);

  const { liveMeters, lastISolarUpdate, lastFusionUpdate, connected } = useTelemetrySocket(Boolean(user));

  const loadDashboard = async () => {
    const d = await apiFetch<DashboardPayload>('/api/dashboard');
    setDashboard(d);
  };

  useEffect(() => {
    apiFetch<{ user: User }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (user) {
      loadDashboard().catch(() => {});
    } else {
      setDashboard(null);
    }
  }, [user]);

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--sp-bg)] text-sm text-[var(--sp-text-muted)]">
        Memeriksa sesi pengguna...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLogin={(u) => setUser(u)} />;
  }

  if (!dashboard) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--sp-bg)] text-sm text-[var(--sp-text-muted)]">
        Memuat ringkasan telemetry SmartPower...
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route
          element={
            <Layout
              user={user}
              buildings={dashboard.buildings}
              liveMeters={liveMeters}
              wsConnected={connected}
              onLogout={handleLogout}
              onSimulated={loadDashboard}
            />
          }
        >
          <Route
            path="/"
            element={
              <DashboardPage
                dashboard={dashboard}
                liveMeters={liveMeters}
                lastISolarUpdate={lastISolarUpdate}
                lastFusionUpdate={lastFusionUpdate}
              />
            }
          />
          <Route
            path="/buildings"
            element={<BuildingsIndexPage dashboard={dashboard} liveMeters={liveMeters} />}
          />
          <Route
            path="/buildings/:slug"
            element={<BuildingDetailPage liveMeters={liveMeters} />}
          />
          <Route
            path="/isolarcloud"
            element={<ISolarCloudPage user={user} lastISolarUpdate={lastISolarUpdate} />}
          />
          <Route
            path="/fusionsolar"
            element={<FusionSolarPage user={user} lastFusionUpdate={lastFusionUpdate} />}
          />
          <Route
            path="/history"
            element={<HistoryPage meters={dashboard.meters} />}
          />
          <Route
            path="/profile"
            element={<ProfilePage user={user} onUserUpdated={setUser} />}
          />
          <Route
            path="/users"
            element={
              user.level <= 2 ? (
                <UsersPage currentUser={user} />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route
            path="/api-datacenter"
            element={
              user.level <= 2 ? (
                <DataCenterApiPage />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
export default App;
