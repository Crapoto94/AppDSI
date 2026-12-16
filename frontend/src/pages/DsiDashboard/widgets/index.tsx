import React, { Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';
import type { MapWidgetProps } from './MailAnalyseMapCommon';

const TicketsKpiWidget      = lazy(() => import('./TicketsKpiWidget'));
const TicketsTrendWidget    = lazy(() => import('./TicketsTrendWidget'));
const TicketsStatusWidget   = lazy(() => import('./TicketsStatusWidget'));
const TicketsCategoriesWidget = lazy(() => import('./TicketsCategoriesWidget'));
const TicketsTechWidget     = lazy(() => import('./TicketsTechWidget'));
const TicketsSlaWidget      = lazy(() => import('./TicketsSlaWidget'));
const TicketsBacklogWidget  = lazy(() => import('./TicketsBacklogWidget'));
const TicketsWeeklyWidget   = lazy(() => import('./TicketsWeeklyWidget'));
const TicketsClosuresPerAgentWidget = lazy(() => import('./TicketsClosuresPerAgentWidget'));
const TicketsHotlinePerAgentWidget = lazy(() => import('./TicketsHotlinePerAgentWidget'));
const TicketsHotlineTicketRateWidget = lazy(() => import('./TicketsHotlineTicketRateWidget'));
const TicketsEscaladesNonQualifieesWidget = lazy(() => import('./TicketsEscaladesNonQualifieesWidget'));
const TicketsPerfWidget     = lazy(() => import('./TicketsPerfWidget'));
const TicketsMonthlyWidget  = lazy(() => import('./TicketsMonthlyWidget'));
const CopieursKpiWidget     = lazy(() => import('./CopieursKpiWidget'));
const CopieursEvolutionWidget = lazy(() => import('./CopieursEvolutionWidget'));
const CopieursCostsWidget   = lazy(() => import('./CopieursCostsWidget'));
const CopieursTopDirWidget  = lazy(() => import('./CopieursTopDirWidget'));
const CopieursAlertsWidget  = lazy(() => import('./CopieursAlertsWidget'));
const BudgetKpiWidget       = lazy(() => import('./BudgetKpiWidget'));
const BudgetTrendWidget     = lazy(() => import('./BudgetTrendWidget'));
const BudgetInvoicesWidget  = lazy(() => import('./BudgetInvoicesWidget'));
const BudgetRecentInvoicesWidget = lazy(() => import('./BudgetRecentInvoicesWidget'));
const BudgetRecentOrdersWidget   = lazy(() => import('./BudgetRecentOrdersWidget'));
const BudgetDgpWidget            = lazy(() => import('./BudgetDgpWidget'));
const BudgetEnsWidget            = lazy(() => import('./BudgetEnsWidget'));
const MagappMaintenancesWidget = lazy(() => import('./MagappMaintenancesWidget'));
const MagappIdeasWidget     = lazy(() => import('./MagappIdeasWidget'));
const MagappClicksWidget    = lazy(() => import('./MagappClicksWidget'));
const ProjetsWidget         = lazy(() => import('./ProjetsWidget'));
const ProjetsGouvernanceWidget = lazy(() => import('./ProjetsGouvernanceWidget'));
const ParcKpiWidget         = lazy(() => import('./ParcKpiWidget'));
const ParcAgesWidget        = lazy(() => import('./ParcAgesWidget'));
const ParcOsFamilyWidget    = lazy(() => import('./ParcOsFamilyWidget'));
const TicketsRecentWidget   = lazy(() => import('./TicketsRecentWidget'));
const CalendrierDsiWidget   = lazy(() => import('./CalendrierDsiWidget'));
const BackupStatusWidget    = lazy(() => import('./BackupStatusWidget'));
const ReseauSitesWidget     = lazy(() => import('./ReseauSitesWidget'));
const TelecomLinesWidget    = lazy(() => import('./TelecomLinesWidget'));
const TelecomCostWidget     = lazy(() => import('./TelecomCostWidget'));
const TelecomOptimWidget    = lazy(() => import('./TelecomOptimWidget'));
const MailAnalyseMapWorldWidget  = lazy(() => import('./MailAnalyseMapWorldWidget'));
const MailAnalyseMapFranceWidget = lazy(() => import('./MailAnalyseMapFranceWidget'));
const MailAnalyseFailedSigninsWidget = lazy(() => import('./MailAnalyseFailedSigninsWidget'));
const NotesKpiWidget = lazy(() => import('./NotesKpiWidget'));
const NotesWordcloudWidget = lazy(() => import('./NotesWordcloudWidget'));
const EntretiensKpiWidget = lazy(() => import('./EntretiensKpiWidget'));
const EntretiensStatutsWidget = lazy(() => import('./EntretiensStatutsWidget'));
const ReunionsServiceKpiWidget = lazy(() => import('./ReunionsServiceKpiWidget'));
const ReunionsServiceGroupWorkloadWidget = lazy(() => import('./ReunionsServiceGroupWorkloadWidget'));
const ReunionsServiceServiceWorkloadWidget = lazy(() => import('./ReunionsServiceServiceWorkloadWidget'));
const RhDepartsWidget = lazy(() => import('./RhDepartsWidget'));
const SecurisationIndicateursWidget = lazy(() => import('./SecurisationIndicateursWidget'));
const SecurisationKpiWidget = lazy(() => import('./SecurisationKpiWidget'));
const CartoKpiWidget = lazy(() => import('./CartoKpiWidget'));
const CartoCompletudeWidget = lazy(() => import('./CartoCompletudeWidget'));
const CartoStudioIrsWidget = lazy(() => import('./CartoStudioIrsWidget'));
const StudioIrsSyntheseWidget = lazy(() => import('./StudioIrsSyntheseWidget'));
const SecurisationChantiersWidget = lazy(() => import('./SecurisationChantiersWidget'));
const SecurisationCouvertureWidget = lazy(() => import('./SecurisationCouvertureWidget'));

const ConsommablesWidget = lazy(() => import('./CounterWidget').then(m => ({ default: m.ConsommablesWidget })));
const CertificatsWidget  = lazy(() => import('./CounterWidget').then(m => ({ default: m.CertificatsWidget })));
const ContratsWidget     = lazy(() => import('./CounterWidget').then(m => ({ default: m.ContratsWidget })));
const TachesWidget       = lazy(() => import('./CounterWidget').then(m => ({ default: m.TachesWidget })));
const PretsWidget        = lazy(() => import('./CounterWidget').then(m => ({ default: m.PretsWidget })));

const WIDGET_MAP: Record<string, React.ComponentType> = {
  tickets_kpi:        TicketsKpiWidget,
  tickets_trend:      TicketsTrendWidget,
  tickets_status:     TicketsStatusWidget,
  tickets_categories: TicketsCategoriesWidget,
  tickets_technicians: TicketsTechWidget,
  tickets_sla:        TicketsSlaWidget,
  tickets_backlog:    TicketsBacklogWidget,
  tickets_weekly:     TicketsWeeklyWidget,
  tickets_closures_per_agent: TicketsClosuresPerAgentWidget,
  tickets_hotline_per_agent: TicketsHotlinePerAgentWidget,
  tickets_hotline_ticket_rate: TicketsHotlineTicketRateWidget,
  tickets_escalades_non_qualifiees: TicketsEscaladesNonQualifieesWidget,
  tickets_perf:       TicketsPerfWidget,
  tickets_monthly:    TicketsMonthlyWidget,
  copieurs_kpi:       CopieursKpiWidget,
  copieurs_evolution: CopieursEvolutionWidget,
  copieurs_costs:     CopieursCostsWidget,
  copieurs_top_dir:   CopieursTopDirWidget,
  copieurs_alerts:    CopieursAlertsWidget,
  budget_kpi:         BudgetKpiWidget,
  budget_trend:       BudgetTrendWidget,
  budget_invoices:    BudgetInvoicesWidget,
  budget_recent_invoices: BudgetRecentInvoicesWidget,
  budget_recent_orders:   BudgetRecentOrdersWidget,
  budget_dgp:             BudgetDgpWidget,
  budget_ens:             BudgetEnsWidget,
  magapp_maintenances: MagappMaintenancesWidget,
  magapp_ideas:       MagappIdeasWidget,
  magapp_clicks:      MagappClicksWidget,
  consommables:       ConsommablesWidget,
  certificats:        CertificatsWidget,
  contrats:           ContratsWidget,
  taches:             TachesWidget,
  prets:              PretsWidget,
  projets:            ProjetsWidget,
  projets_gouvernance: ProjetsGouvernanceWidget,
  parc_kpi:           ParcKpiWidget,
  parc_ages:          ParcAgesWidget,
  parc_os_family:     ParcOsFamilyWidget,
  tickets_recent:     TicketsRecentWidget,
  calendrier_dsi:     CalendrierDsiWidget,
  backup_status:      BackupStatusWidget,
  reseau_sites:       ReseauSitesWidget,
  telecom_lines_kpi:  TelecomLinesWidget,
  telecom_cost_kpi:   TelecomCostWidget,
  telecom_optim_kpi:  TelecomOptimWidget,
  mail_analyse_map_world:  MailAnalyseMapWorldWidget,
  mail_analyse_map_france: MailAnalyseMapFranceWidget,
  mail_analyse_failed_signins: MailAnalyseFailedSigninsWidget,
  notes_kpi:               NotesKpiWidget,
  notes_wordcloud:         NotesWordcloudWidget,
  entretiens_kpi:          EntretiensKpiWidget,
  entretiens_statuts:      EntretiensStatutsWidget,
  reunions_service_kpi:    ReunionsServiceKpiWidget,
  reunions_service_group_workload: ReunionsServiceGroupWorkloadWidget,
  reunions_service_service_workload: ReunionsServiceServiceWorkloadWidget,
  rh_departs:              RhDepartsWidget,
  securisation_kpi:        SecurisationKpiWidget,
  carto_kpi:               CartoKpiWidget,
  carto_completude:        CartoCompletudeWidget,
  carto_studio_irs:        CartoStudioIrsWidget,
  studio_irs_synthese:     StudioIrsSyntheseWidget,
  securisation_indicateurs: SecurisationIndicateursWidget,
  securisation_chantiers:  SecurisationChantiersWidget,
  securisation_couverture: SecurisationCouvertureWidget,
  // Alias rétro-compatibilité : les tableaux existants enregistrés avec l'ancienne clé
  // unique (carte monde + carte pays empilées) affichent désormais la carte monde.
  mail_analyse_map:        MailAnalyseMapWorldWidget,
};

const Fallback = () => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
    <Loader2 size={20} color="#94a3b8" style={{ animation: 'spin 1s linear infinite' }} />
  </div>
);

export function renderWidget(
  key: string,
  config?: MapWidgetProps['config'],
  onConfigChange?: (patch: Record<string, unknown>) => void,
) {
  const Component = WIDGET_MAP[key] as React.ComponentType<MapWidgetProps>;
  if (!Component) return <div style={{ padding: 16, color: '#94a3b8', fontSize: 12 }}>Widget inconnu : {key}</div>;
  return (
    <Suspense fallback={<Fallback />}>
      <Component config={config} onConfigChange={onConfigChange} />
    </Suspense>
  );
}

export { WIDGET_MAP };
