import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LandingPage } from './pages/LandingPage';
import { CreateSessionPage } from './pages/CreateSessionPage';
import { TeacherDashboardPage } from './pages/TeacherDashboardPage';
import { StudentSessionPage } from './pages/StudentSessionPage';
import { DemoActivityPage } from './pages/DemoActivityPage';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/create" element={<CreateSessionPage />} />
        <Route path="/teacher/:code" element={<TeacherDashboardPage />} />
        <Route path="/session/:code" element={<StudentSessionPage />} />
        <Route path="/demo-activity" element={<DemoActivityPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
