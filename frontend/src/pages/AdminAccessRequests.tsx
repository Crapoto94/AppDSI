import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { UserCheck, UserX, Clock, ShieldCheck, Loader2, RefreshCw } from 'lucide-react';
import AgentPresenceBadge from '../components/AgentPresenceBadge';
import { HubAdminStyles } from './Admin/hubAdminUi';

interface AccessRequest {
    id: number;
    user_id: number;
    username: string;
    requested_tiles: string;
    status: string;
    created_at: string;
}

interface Tile {
    id: number;
    title: string;
}

const AdminAccessRequests: React.FC = () => {
    const [requests, setRequests] = useState<AccessRequest[]>([]);
    const [tiles, setTiles] = useState<Tile[]>([]);
    const [loading, setLoading] = useState(true);
    const { token } = useAuth();

    const fetchTiles = async () => {
        try {
            const res = await axios.get('/api/tiles-all');
            setTiles(res.data);
        } catch (err) {
            console.error('Error fetching tiles:', err);
        }
    };

    const fetchRequests = async () => {
        setLoading(true);
        try {
            const res = await axios.get('/api/admin/access-requests', {
                headers: { Authorization: `Bearer ${token}` }
            });
            setRequests(res.data);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { 
        fetchTiles();
        fetchRequests(); 
    }, []);

    const getTileTitle = (id: string) => {
        const tile = tiles.find(t => t.id === parseInt(id));
        return tile ? tile.title : `Service #${id}`;
    };

    const handleAction = async (id: number, action: 'approve' | 'reject') => {
        try {
            await axios.post(`/api/admin/access-requests/${id}/${action}`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });
            fetchRequests();
        } catch (err: any) {
            console.error('Access request action error:', err?.response?.data || err);
            alert(`Erreur lors de l'action : ${err?.response?.data?.message || err?.message || 'Erreur inconnue'}`);
        }
    };

    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr);
        return new Intl.DateTimeFormat('fr-FR', { 
            day: '2-digit', 
            month: 'long', 
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    };

    return (
        <div className="hub-ui">
            <HubAdminStyles />
            <section className="hub-panel">
                <div className="hub-panel-head">
                    <div className="hub-panel-titles">
                        <h2 className="hub-panel-title">
                            <ShieldCheck size={18} color="#2563eb" />
                            Demandes d'accès en attente
                            {!loading && <span className={`hub-count ${requests.length > 0 ? 'hub-count-alert' : ''}`}>{requests.length}</span>}
                        </h2>
                        <p className="hub-panel-desc">Approuvez ou refusez l'accès aux tuiles demandé par les utilisateurs.</p>
                    </div>
                    <div className="hub-panel-actions">
                        <button className="hub-btn hub-btn-secondary" onClick={fetchRequests} disabled={loading}>
                            <RefreshCw size={15} className={loading ? 'hub-spin' : undefined} /> Actualiser
                        </button>
                    </div>
                </div>

                {loading ? (
                    <div className="hub-loading"><Loader2 size={18} className="hub-spin" /> Chargement…</div>
                ) : requests.length === 0 ? (
                    <div className="hub-empty">
                        <ShieldCheck size={28} color="#16a34a" />
                        <strong>Aucune demande en attente</strong>
                        <span>Toutes les demandes d'accès ont été traitées.</span>
                    </div>
                ) : (
                    <div className="hub-table-wrap">
                        <table className="hub-table">
                            <thead>
                                <tr>
                                    <th>Demandeur</th>
                                    <th>Demandé le</th>
                                    <th>Tuiles demandées</th>
                                    <th className="hub-col-actions">Décision</th>
                                </tr>
                            </thead>
                            <tbody>
                                {requests.map(req => {
                                    const tileIds = String(req.requested_tiles || '').split(',').map(id => id.trim()).filter(Boolean);
                                    return (
                                        <tr key={req.id}>
                                            <td>
                                                <div className="hub-person">
                                                    <div className="hub-avatar">{(req.username || '??').substring(0, 2)}</div>
                                                    <div className="hub-person-text">
                                                        <span className="hub-person-main">
                                                            <span className="hub-ellipsis">{req.username}</span>
                                                            <AgentPresenceBadge name={req.username} />
                                                        </span>
                                                        {req.status !== 'pending' && <span className="hub-person-sub">{req.status}</span>}
                                                    </div>
                                                </div>
                                            </td>
                                            <td style={{ whiteSpace: 'nowrap' }}>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#64748b' }}>
                                                    <Clock size={13} /> {formatDate(req.created_at)}
                                                </span>
                                            </td>
                                            <td>
                                                <div className="hub-chips">
                                                    {tileIds.map((id, idx) => (
                                                        <span key={idx} className="hub-chip" title={getTileTitle(id)}>{getTileTitle(id)}</span>
                                                    ))}
                                                    {tileIds.length === 0 && <span className="hub-muted">Aucune tuile précisée</span>}
                                                </div>
                                            </td>
                                            <td className="hub-col-actions">
                                                <div className="hub-row-actions" style={{ gap: 6 }}>
                                                    <button
                                                        onClick={() => handleAction(req.id, 'reject')}
                                                        className="hub-btn hub-btn-danger-outline hub-btn-sm"
                                                        title="Rejeter la demande"
                                                    >
                                                        <UserX size={14} /> Refuser
                                                    </button>
                                                    <button
                                                        onClick={() => handleAction(req.id, 'approve')}
                                                        className="hub-btn hub-btn-success hub-btn-sm"
                                                        title="Approuver la demande"
                                                    >
                                                        <UserCheck size={14} /> Approuver
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            <style>{`
                .hub-count.hub-count-alert { background: #fee2e2; color: #b91c1c; }
            `}</style>
        </div>
    );
};

export default AdminAccessRequests;
