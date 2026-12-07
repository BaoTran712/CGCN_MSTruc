import React, { useState } from 'react';
import { ActiveNavTab, Application, User } from '../../types';
import { Sidebar } from './Sidebar';
import { Header } from './Header';

interface MainLayoutProps {
  children: React.ReactNode;
  activeTab: ActiveNavTab;
  onNavigate: (tab: ActiveNavTab) => void;
  currentUser: User;
  pendingCount: number;
  myDossierCount: number;
  archivedCount?: number;
  dossiers?: Application[];
  onSelectDossier?: (dossier: Application) => void;
  onSignOut: () => void;
}

export const MainLayout: React.FC<MainLayoutProps> = ({
  children,
  activeTab,
  onNavigate,
  currentUser,
  pendingCount,
  myDossierCount,
  archivedCount = 0,
  dossiers = [],
  onSelectDossier,
  onSignOut,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans text-slate-800 antialiased">
      <div className="flex-1 flex">
        <Sidebar
          activeTab={activeTab}
          onNavigate={(tab) => {
            onNavigate(tab);
            setMobileMenuOpen(false);
          }}
          currentUser={currentUser}
          pendingCount={pendingCount}
          myDossierCount={myDossierCount}
          archivedCount={archivedCount}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onSignOut={onSignOut}
        />

        <div className="lg:pl-64 flex flex-col flex-1 min-w-0">
          <Header
            currentUser={currentUser}
            onNavigate={onNavigate}
            activeTab={activeTab}
            pendingCount={pendingCount}
            dossiers={dossiers}
            onSelectDossier={onSelectDossier}
            onSignOut={onSignOut}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />

          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
};
