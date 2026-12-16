import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { Save, Plus, Trash2, Edit2, Sliders, Search, Loader2 } from 'lucide-react';
import { HubAdminStyles } from './Admin/hubAdminUi';

interface Setting {
    id: number;
    setting_key: string;
    setting_value: string;
    description: string;
}

const AdminSettings: React.FC = () => {
    const { token } = useAuth();
    const [settings, setSettings] = useState<Setting[]>([]);
    const [loading, setLoading] = useState(true);
    const [editMode, setEditMode] = useState<string | null>(null); // null means no row is being edited, 'new' means adding new row, or setting_key of row being edited

    const [formKey, setFormKey] = useState('');
    const [formValue, setFormValue] = useState('');
    const [formDescription, setFormDescription] = useState('');
    const [filter, setFilter] = useState(''); // filtre d'affichage, purement local

    useEffect(() => {
        fetchSettings();
    }, [token]);

    const fetchSettings = async () => {
        try {
            const res = await axios.get('/api/admin/settings', {
                headers: { Authorization: `Bearer ${token}` }
            });
            setSettings(res.data);
        } catch (err) {
            console.error('Erreur lecture settings', err);
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            await axios.post('/api/admin/settings', {
                setting_key: formKey,
                setting_value: formValue,
                description: formDescription
            }, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setEditMode(null);
            fetchSettings();
        } catch (err) {
            console.error('Erreur sauvegarde setting', err);
            alert("Erreur lors de la sauvegarde.");
        }
    };

    const handleDelete = async (key: string) => {
        if (!window.confirm(`Êtes-vous sûr de vouloir supprimer la variable "${key}" ?`)) return;
        try {
            await axios.delete(`/api/admin/settings/${key}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            fetchSettings();
        } catch (err) {
            console.error('Erreur suppression', err);
            alert("Erreur lors de la suppression.");
        }
    };

    const startEdit = (setting: Setting) => {
        setFormKey(setting.setting_key);
        setFormValue(setting.setting_value);
        setFormDescription(setting.description || '');
        setEditMode(setting.setting_key);
    };

    const startNew = () => {
        setFormKey('');
        setFormValue('');
        setFormDescription('');
        setEditMode('new');
    };

    const q = filter.trim().toLowerCase();
    const visibleSettings = q
        ? settings.filter(s => s.setting_key === editMode // la ligne en cours d'édition reste toujours visible
            || [s.setting_key, s.setting_value, s.description].some(v => String(v ?? '').toLowerCase().includes(q)))
        : settings;

    const editActions = (canSave: boolean) => (
        <div className="hub-row-actions" style={{ gap: 6 }}>
            <button className="hub-btn hub-btn-secondary hub-btn-sm" onClick={() => setEditMode(null)}>Annuler</button>
            <button className="hub-btn hub-btn-primary hub-btn-sm" onClick={handleSave} disabled={!canSave}><Save size={14} /> Enregistrer</button>
        </div>
    );

    return (
        <div className="hub-ui">
            <HubAdminStyles />
            <section className="hub-panel">
                <div className="hub-panel-head">
                    <div className="hub-panel-titles">
                        <h2 className="hub-panel-title">
                            <Sliders size={18} color="#2563eb" />
                            Paramètres système
                            {!loading && (
                                <span className="hub-count">{q ? `${visibleSettings.length} sur ${settings.length}` : settings.length}</span>
                            )}
                        </h2>
                        <p className="hub-panel-desc">Variables de configuration globales de l'application (clé, valeur, description).</p>
                    </div>
                    <div className="hub-panel-actions">
                        <div className="hub-search">
                            <Search size={16} />
                            <input
                                className="hub-input"
                                type="text"
                                placeholder="Filtrer par clé, valeur, description…"
                                aria-label="Filtrer les variables"
                                value={filter}
                                onChange={e => setFilter(e.target.value)}
                            />
                        </div>
                        <button className="hub-btn hub-btn-primary" onClick={startNew} disabled={loading || editMode !== null}>
                            <Plus size={16} /> Ajouter une variable
                        </button>
                    </div>
                </div>

                {loading ? (
                    <div className="hub-loading"><Loader2 size={18} className="hub-spin" /> Chargement…</div>
                ) : (
                    <div className="hub-table-wrap">
                        <table className="hub-table hub-settings-table">
                            <colgroup>
                                <col style={{ width: '26%' }} />
                                <col style={{ width: '30%' }} />
                                <col />
                                <col style={{ width: 210 }} />
                            </colgroup>
                            <thead>
                                <tr>
                                    <th>Clé</th>
                                    <th>Valeur</th>
                                    <th>Description</th>
                                    <th className="hub-col-actions">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {editMode === 'new' && (
                                    <tr className="hub-edit-row">
                                        <td><input className="hub-input mono" type="text" value={formKey} onChange={e => setFormKey(e.target.value)} placeholder="Clé unique" aria-label="Clé" autoFocus required /></td>
                                        <td><input className="hub-input mono" type="text" value={formValue} onChange={e => setFormValue(e.target.value)} placeholder="Valeur" aria-label="Valeur" required /></td>
                                        <td><input className="hub-input" type="text" value={formDescription} onChange={e => setFormDescription(e.target.value)} placeholder="Description" aria-label="Description" /></td>
                                        <td className="hub-col-actions">{editActions(!!formKey && !!formValue)}</td>
                                    </tr>
                                )}
                                {visibleSettings.map(s => (
                                    editMode === s.setting_key ? (
                                        <tr key={s.id} className="hub-edit-row">
                                            <td><input className="hub-input mono" type="text" value={formKey} aria-label="Clé" disabled /></td>
                                            <td><input className="hub-input mono" type="text" value={formValue} onChange={e => setFormValue(e.target.value)} aria-label="Valeur" autoFocus required /></td>
                                            <td><input className="hub-input" type="text" value={formDescription} onChange={e => setFormDescription(e.target.value)} aria-label="Description" /></td>
                                            <td className="hub-col-actions">{editActions(!!formValue)}</td>
                                        </tr>
                                    ) : (
                                        <tr key={s.id}>
                                            <td className="hub-set-key">{s.setting_key}</td>
                                            <td className="hub-set-value">{s.setting_value}</td>
                                            <td style={{ color: '#64748b' }}>{s.description || <span className="hub-muted">—</span>}</td>
                                            <td className="hub-col-actions">
                                                <div className="hub-row-actions">
                                                    <button className="hub-iconbtn edit" title="Modifier la variable" aria-label={`Modifier ${s.setting_key}`} onClick={() => startEdit(s)} disabled={editMode !== null}><Edit2 size={15} /></button>
                                                    <button className="hub-iconbtn danger" title="Supprimer la variable" aria-label={`Supprimer ${s.setting_key}`} onClick={() => handleDelete(s.setting_key)} disabled={editMode !== null}><Trash2 size={15} /></button>
                                                </div>
                                            </td>
                                        </tr>
                                    )
                                ))}
                                {visibleSettings.length === 0 && editMode !== 'new' && (
                                    <tr>
                                        <td colSpan={4}>
                                            <div className="hub-empty">
                                                <Sliders size={26} />
                                                <strong>{settings.length === 0 ? 'Aucun paramètre configuré.' : 'Aucune variable ne correspond au filtre.'}</strong>
                                            </div>
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            <style>{`
                .hub-settings-table { table-layout: fixed; min-width: 760px; }
                .hub-settings-table .hub-set-key { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.8rem; font-weight: 600; color: #0f172a; overflow-wrap: anywhere; }
                .hub-settings-table .hub-set-value { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.8rem; color: #334155; overflow-wrap: anywhere; }
                .hub-settings-table .hub-edit-row td, .hub-settings-table tbody tr.hub-edit-row:hover td { background: #eff6ff; }
            `}</style>
        </div>
    );
};

export default AdminSettings;
