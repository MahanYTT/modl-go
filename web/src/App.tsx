import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { WorkstationProvider, useWorkstation } from './lib/context';
import { AppShell } from './components/AppShell';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { PlayersPage } from './pages/PlayersPage';
import { TicketsPage } from './pages/TicketsPage';
import { PunishmentsPage } from './pages/PunishmentsPage';
import { LogsTerminalPage } from './pages/LogsTerminalPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { SettingsPage } from './pages/SettingsPage';
import { PublicPortalPage } from './pages/PublicPortalPage';

function WorkstationRouter() {
  const { loading, user } = useWorkstation();

  if (loading) {
    return (
      <div className="workstation-mesh flex h-screen w-screen flex-col items-center justify-center gap-3 text-[#f4f5f7]">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-indigo-400/30 bg-indigo-500/15 animate-pulse">
          <Shield className="h-5 w-5 text-indigo-300" />
        </div>
        <span className="font-mono text-xs text-[#6c7486]">
          Initializing Modl Workstation…
        </span>
      </div>
    );
  }

  return (
    <Routes>
      {/* Public Auth, Onboarding, Invitations, In-Game 2FA, and Appeal Portal */}
      <Route
        path="/login"
        element={
          user?.authenticated ? <Navigate to="/" replace /> : <AuthPage mode="login" />
        }
      />
      <Route path="/panel/auth" element={<Navigate to="/login" replace />} />
      <Route path="/register" element={<AuthPage mode="register" />} />
      <Route path="/setup" element={<AuthPage mode="register" />} />
      <Route path="/verify" element={<AuthPage mode="verify" />} />
      <Route path="/accept-invitation" element={<AuthPage mode="accept-invite" />} />
      <Route path="/staff-2fa/:token" element={<AuthPage mode="staff-2fa" />} />

      <Route path="/portal" element={<PublicPortalPage initialView="portal" />} />
      <Route path="/appeal" element={<PublicPortalPage initialView="appeal" />} />
      <Route path="/ticket/:id" element={<PublicPortalPage initialView="ticket" />} />

      {/* Authenticated Workstation Routes */}
      <Route
        element={
          user?.authenticated ? <AppShell /> : <Navigate to="/login" replace />
        }
      >
        <Route path="/" element={<DashboardPage />} />
        <Route path="/panel" element={<Navigate to="/" replace />} />
        <Route path="/players" element={<PlayersPage />} />
        <Route path="/players/:uuid" element={<PlayersPage />} />
        <Route path="/tickets" element={<TicketsPage />} />
        <Route path="/tickets/:id" element={<TicketsPage />} />
        <Route path="/punishments" element={<PunishmentsPage />} />
        <Route path="/logs" element={<LogsTerminalPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <WorkstationProvider>
        <WorkstationRouter />
      </WorkstationProvider>
    </BrowserRouter>
  );
}
