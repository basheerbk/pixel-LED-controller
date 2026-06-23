import { Routes, Route } from 'react-router-dom';
import { LandingPage } from './pages/LandingPage';
import { ControllerApp } from './pages/ControllerApp';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/app" element={<ControllerApp />} />
    </Routes>
  );
}
