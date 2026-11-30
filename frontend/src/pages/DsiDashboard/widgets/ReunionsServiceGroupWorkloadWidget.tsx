import { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';

interface Group { name: string; current: number; delta: number }
interface Block { total: number; delta: number; groups: Group[] }
interface Workload { tickets?: Block; tasks?: Block }

const Delta = ({ value }: { value: number }) => (
    <span style={{ fontSize: 10, fontWeight: 700, marginLeft: 6, color: value > 0 ? '#991b1b' : value < 0 ? '#16a34a' : '#94a3b8' }}>
        {value > 0 ? `▲ +${value}` : value < 0 ? `▼ ${value}` : '='}
    </span>
);

const td = { padding: '3px 6px', textAlign: 'right' as const, whiteSpace: 'nowrap' as const };

export default function ReunionsServiceGroupWorkloadWidget({ by = 'group' }: { by?: 'group' | 'service' }) {
    const label = by === 'service' ? 'Service' : 'Groupe';
    const { token } = useAuth();
    const [data, setData] = useState<Workload | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        axios.get(`/api/reunions-service/group-workload?by=${by}`, { headers: { Authorization: `Bearer ${token}` } })
            .then(r => setData(r.data))
            .catch(e => setError(e?.response?.data?.error || 'Erreur'))
            .finally(() => setLoading(false));
    }, [token, by]);

    const tickets = data?.tickets;
    const tasks = data?.tasks;
    const names = [...new Set([...(tickets?.groups || []), ...(tasks?.groups || [])].map(g => g.name))];
    const cell = (block: Block | undefined, name: string) => {
        const g = block?.groups?.find(x => x.name === name);
        return <>{g?.current ?? 0}<Delta value={g?.delta ?? 0} /></>;
    };

    return (
        <WidgetWrapper title={`Charge restante par ${label.toLowerCase()} (7 j)`} loading={loading} error={error}>
            <div style={{ overflow: 'auto', height: '100%' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                    <thead>
                        <tr style={{ color: '#64748b', borderBottom: '1px solid #e2e8f0' }}>
                            <th style={{ ...td, textAlign: 'left' }}>{label}</th>
                            <th style={td}>Tickets ouverts</th>
                            <th style={td}>Tâches de tickets</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr style={{ fontWeight: 800, borderBottom: '1px solid #e2e8f0' }}>
                            <td style={{ ...td, textAlign: 'left' }}>Total</td>
                            <td style={td}>{tickets?.total ?? 0}<Delta value={tickets?.delta ?? 0} /></td>
                            <td style={td}>{tasks?.total ?? 0}<Delta value={tasks?.delta ?? 0} /></td>
                        </tr>
                        {names.map(name => (
                            <tr key={name} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                <td style={{ ...td, textAlign: 'left', color: '#374151' }}>{name}</td>
                                <td style={td}>{cell(tickets, name)}</td>
                                <td style={td}>{cell(tasks, name)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </WidgetWrapper>
    );
}
