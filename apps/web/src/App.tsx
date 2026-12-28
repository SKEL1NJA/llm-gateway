import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { LoginPage } from "@/features/auth/LoginPage";
import { RegisterPage } from "@/features/auth/RegisterPage";
import { DashboardShell, GuestOnly, RequireAuth } from "@/features/auth/SessionGuards";
import {
  ProjectLayout,
  ProjectSectionPlaceholder,
} from "@/features/projects/ProjectLayout";
import { ProjectsPage } from "@/features/projects/ProjectsPage";

const defaultQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<GuestOnly />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route element={<DashboardShell />}>
          <Route path="/" element={<Navigate to="/projects" replace />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<Navigate to="keys" replace />} />
            <Route
              path="keys"
              element={<ProjectSectionPlaceholder title="API Keys" />}
            />
            <Route
              path="routing"
              element={<ProjectSectionPlaceholder title="Routing & Fallback" />}
            />
            <Route
              path="usage"
              element={<ProjectSectionPlaceholder title="Usage & Logs" />}
            />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={defaultQueryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
