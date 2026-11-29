import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { Loading } from "./components/ui";
import { Login } from "./pages/Login";
import { Account } from "./pages/Account";
import { Dashboard } from "./pages/Dashboard";
import { ClientsList, ClientDetail } from "./pages/Clients";
import { StaffList, StaffDetail } from "./pages/Staff";
import { Documents } from "./pages/Documents";
import { IncidentsList, IncidentDetail, IncidentNew } from "./pages/Incidents";
import { HomesList, HomeMonth } from "./pages/Homes";
import { LogReview, LogNew } from "./pages/Logs";
import { FormsList, FormDetail } from "./pages/Forms";
import { Tasks } from "./pages/Tasks";
import { Chat } from "./pages/Chat";
import { Approvals } from "./pages/Approvals";
import { IConnect, QA } from "./pages/Queues";
import { Settings } from "./pages/Settings";
import { MyWork } from "./pages/MyWork";

function Home() {
  const { me, can } = useAuth();
  if (can("dashboard")) return <Dashboard />;
  if (me?.user.role === "DATA_ENTRY") return <Navigate to="/iconnect" replace />;
  return <Navigate to="/me" replace />;
}

export function App() {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!me && loc.pathname !== "/login") return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return (
    <Routes>
      <Route path="/login" element={me ? <Navigate to="/" replace /> : <Login />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Home />} />
        <Route path="/account" element={<Account />} />
        <Route path="/me" element={<MyWork />} />
        <Route path="/clients" element={<ClientsList />} />
        <Route path="/clients/:id" element={<ClientDetail />} />
        <Route path="/staff" element={<StaffList />} />
        <Route path="/staff/:id" element={<StaffDetail />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/incidents" element={<IncidentsList />} />
        <Route path="/incidents/new" element={<IncidentNew />} />
        <Route path="/incidents/:id" element={<IncidentDetail />} />
        <Route path="/homes" element={<HomesList />} />
        <Route path="/homes/:id" element={<HomeMonth />} />
        <Route path="/log-review" element={<LogReview />} />
        <Route path="/logs/new" element={<LogNew />} />
        <Route path="/forms" element={<FormsList />} />
        <Route path="/forms/:id" element={<FormDetail />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/chat" element={<Chat />} />
        <Route path="/approvals" element={<Approvals />} />
        <Route path="/iconnect" element={<IConnect />} />
        <Route path="/qa" element={<QA />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<div className="page"><h1>Page not found</h1><p className="muted">Use the menu on the left to find what you need.</p></div>} />
      </Route>
    </Routes>
  );
}
