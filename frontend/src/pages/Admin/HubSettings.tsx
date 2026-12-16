import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { Users, LayoutGrid, Sliders, ShieldCheck, KeyRound } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import Admin from '../Admin';
import AdminSettings from '../AdminSettings';
import AdminAccessRequests from '../AdminAccessRequests';
import UniversalPassword from './UniversalPassword';

type TabKey = 'users' | 'tiles' | 'settings' | 'access-requests' | 'universal';

interface TabDef {
  key: TabKey;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  superadminOnly?: boolean;
}

const TABS: TabDef[] = [
  { key: 'users', label: 'Utilisateurs', icon: Users },
  { key: 'tiles', label: 'Configuration Hub', icon: LayoutGrid },
  { key: 'settings', label: 'Paramètres', icon: Sliders },
  { key: 'access-requests', label: "Demandes d'accès", icon: ShieldCheck, superadminOnly: true },
  { key: 'universal', label: 'Accès de secours', icon: KeyRound, superadminOnly: true },
];

const HubSettings: React.FC = () => {
  const { token, user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin' || ['admin', 'adminhub'].includes(user?.username?.toLowerCase() || '');
  const [searchParams, setSearchParams] = useSearchParams();
  const [pendingCount, setPendingCount] = useState(0);

  const visibleTabs = TABS.filter(t => !t.superadminOnly || isSuperAdmin);

  // Onglet actif déduit de l'URL (?tab=...), défaut : premier onglet visible.
  const requested = (searchParams.get('tab') || '') as TabKey;
  const activeTab: TabKey = visibleTabs.some(t => t.key === requested) ? requested : 'users';

  const setActiveTab = (key: TabKey) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('tab', key);
      return next;
    }, { replace: true });
  };

  // Badge « demandes d'accès » (superadmin uniquement)
  useEffect(() => {
    if (!token || !isSuperAdmin) return;
    const fetchPending = async () => {
      try {
        const res = await axios.get('/api/admin/access-requests', { headers: { Authorization: `Bearer ${token}` } });
        setPendingCount(Array.isArray(res.data) ? res.data.length : 0);
      } catch { /* silencieux */ }
    };
    fetchPending();
    const interval = setInterval(fetchPending, 30000);
    return () => clearInterval(interval);
  }, [token, isSuperAdmin]);

  return (
    <div className="hub-settings">
      <header className="hub-settings-head">
        <h1 className="hub-settings-title">Paramétrage Hub</h1>
        <p className="hub-settings-subtitle">Comptes, tuiles de la page d'accueil et réglages généraux du DSI Hub</p>
      </header>

      <div className="hub-tabs" role="tablist" aria-label="Rubriques du paramétrage">
        {visibleTabs.map(tab => {
          const Icon = tab.icon;
          const active = tab.key === activeTab;
          return (
            <button
              key={tab.key}
              role="tab"
              aria-selected={active}
              className={`hub-tab ${active ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.key)}
            >
              <Icon size={16} />
              <span>{tab.label}</span>
              {tab.key === 'access-requests' && pendingCount > 0 && (
                <span className="hub-tab-badge" title={`${pendingCount} demande${pendingCount > 1 ? 's' : ''} en attente`}>{pendingCount}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="hub-tab-panel" role="tabpanel">
        {activeTab === 'users' && <Admin section="users" />}
        {activeTab === 'tiles' && <Admin section="tiles" />}
        {activeTab === 'settings' && <AdminSettings />}
        {activeTab === 'access-requests' && isSuperAdmin && <AdminAccessRequests />}
        {activeTab === 'universal' && isSuperAdmin && <UniversalPassword />}
      </div>

      <style>{`
        .hub-settings { display: flex; flex-direction: column; max-width: 1500px; margin: 0 auto; }
        .hub-settings-head { margin-bottom: 14px; }
        .hub-settings-title { font-size: 1.35rem; font-weight: 800; color: #0f172a; margin: 0 0 2px 0; line-height: 1.25; }
        .hub-settings-subtitle { font-size: 0.85rem; color: #64748b; margin: 0; font-weight: 400; }

        /* Onglets soulignés : la barre reste visible quand le contenu défile */
        .hub-tabs {
          display: flex; gap: 4px; overflow-x: auto;
          border-bottom: 1px solid #e2e8f0; margin-bottom: 18px;
          position: sticky; top: 0; z-index: 20; background: #f8fafc;
          padding-top: 6px;
        }
        .hub-tab {
          display: inline-flex; align-items: center; gap: 8px;
          padding: 10px 14px; border: none; background: transparent;
          border-bottom: 2px solid transparent; margin-bottom: -1px;
          color: #64748b; font-family: inherit; font-weight: 600; font-size: 0.875rem;
          cursor: pointer; white-space: nowrap; transition: color .15s, border-color .15s;
        }
        .hub-tab:hover { color: #0f172a; border-bottom-color: #cbd5e1; }
        .hub-tab.active { color: #2563eb; border-bottom-color: #2563eb; }
        .hub-tab:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; border-radius: 6px; }
        .hub-tab-badge {
          background: #dc2626; color: #fff; font-size: 11px; font-weight: 700;
          min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
          display: inline-flex; align-items: center; justify-content: center;
        }
      `}</style>
    </div>
  );
};

export default HubSettings;
