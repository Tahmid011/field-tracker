import React from 'react';
import AuthGate from './src/screens/AuthGate';
import DemoApp from './src/screens/DemoApp';
export default function App() {
  return <AuthGate>{(profile, logout) => <DemoApp key={`${profile.uid}:${profile.companyId}:${profile.role}`} profile={profile} logout={logout} />}</AuthGate>;
}
