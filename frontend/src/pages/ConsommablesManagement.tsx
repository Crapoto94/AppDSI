import { formatOrgName } from '../utils/orgName';
import React, { useEffect, useRef, useState } from 'react';
import Header from '../components/Header';
import { useAuth } from '../contexts/AuthContext';
import {
  ChevronRight, Download, X, Plus, Edit2, Trash2, Search, Package,
  AlertCircle, CheckCircle, Clock, BookOpen, ArrowRight, ListChecks, Tag, Image,
  ShoppingCart, Printer, ChevronLeft, ShoppingBag, Trash, User, Calendar, Building2, Phone, Archive,
  Paperclip, Mail, Ticket, FolderArchive
} from 'lucide-react';
import axios from 'axios';
import DesignationImagesManager from './DesignationImagesManager';
import { ConsommablesManagers, StockBadge, StockModal, canUseStock, hasStockAction } from './ConsommablesStock';
import type { StockLine } from './ConsommablesStock';
import AgentPresenceBadge from '../components/AgentPresenceBadge';
import DocumentViewer from '../components/DocumentViewer';
import { openAttachmentViewer } from '../components/AttachmentViewer';
import { resolveDesignationImageUrl } from '../utils/designationImages';
import { getConsumableTypeIcon } from '../utils/consumableTypeIcon';

interface ConsumableType {
  id: number;
  name: string;
  display_name: string;
}

interface ConsumableArticle {
  id: number;
  designation?: string;
  article: string;
  code_fabricant?: string;
  ref_commande: string;
  stock?: number;
  type_id?: number;
  type_name?: string;
  type_display_name?: string;
}

interface ConsumableRequest {
  id: number;
  user_id: number;
  username: string;
  email: string;
  date_commande: string;
  direction: string;
  service: string;
  nom_referent: string;
  tel_complet: string;
  type_consommable: string;
  articles: { id: number; catalog_id?: number; article: string; designation?: string; code_fabricant?: string; quantite: number; ref_commande: string; quantite_stock?: number; stock?: number }[];
  created_at: string;
  status: 'pending' | 'approved' | 'rejected' | 'ordered' | 'closed' | 'served';
  order_number?: string;
  tier?: string;
  total_amount_ttc?: number;
  is_school?: boolean;
  user_comment?: string;
  archived: boolean;
  source?: 'web' | 'mail';
  mail_subject?: string | null;
  mail_from?: string | null;
  mail_received_at?: string | null;
  source_document_id?: number | null;
  ticket_id?: number | null;
  to_archive?: boolean;
  ar_code?: string | null;
  ar_sent_at?: string | null;
  ar_reply_at?: string | null;
  ar_reply_document_id?: number | null;
  documents?: {
    id: number;
    title: string;
    original_name?: string | null;
    mimetype?: string | null;
    size?: number | null;
    kind?: string;
    version?: number;
  }[];
}

interface TicketDraft {
  request_id: number;
  ticket_id?: number | null;
  title: string;
  content: string;
  request: {
    id: number;
    nom_referent?: string;
    email?: string;
    direction?: string;
    service?: string;
    tel_complet?: string;
    type_name?: string;
    date_commande?: string;
    source?: string;
    mail_subject?: string;
    mail_from?: string;
  };
  articles: { article?: string; designation?: string; ref?: string; quantite: number }[];
}

interface CartItem {
  catalogId: number;
  designation: string;
  article: string;
  codeFabricant: string;
  refCommande: string;
  quantite: number;
}

const CART_STORAGE_KEY = 'consommables_cart';

/** Date de saisie du formulaire (« AAAA-MM-JJ », valeur d'un <input type="date">) rendue en JJ/MM/AAAA. */
const frDate = (d?: string | null) => (d ? d.split('-').reverse().join('/') : '');

const ConsommablesManagement: React.FC = () => {
  const { user, token } = useAuth();

  // Check if user is admin (by role or by authorized_urls)
  const isAdminForConsommables =
    user?.role === 'admin' ||
    user?.role === 'superadmin' ||
    (user?.authorized_urls && (
      user.authorized_urls.includes('/consommables') ||
      user.authorized_urls.includes('*')
    ));

  console.log('[Consommables] User:', user?.username);
  console.log('[Consommables] Role:', user?.role);
  console.log('[Consommables] Authorized URLs:', user?.authorized_urls);
  console.log('[Consommables] isAdminForConsommables:', isAdminForConsommables);

  const [activeTab, setActiveTab] = useState<'requests' | 'catalog' | 'images' | 'recap' | 'managers'>('requests');
  const [stockRequest, setStockRequest] = useState<{ id: number; lines: StockLine[] } | null>(null);
  const [requests, setRequests] = useState<ConsumableRequest[]>([]);
  // Visionneuse du fichier original (.eml) des demandes reçues par mail.
  const [viewerDocId, setViewerDocId] = useState<number | null>(null);
  // Aperçu modifiable du ticket avant création depuis une demande.
  const [ticketDraft, setTicketDraft] = useState<TicketDraft | null>(null);
  const [ticketDraftLoading, setTicketDraftLoading] = useState(false);
  const [ticketCreating, setTicketCreating] = useState(false);
  const [ticketError, setTicketError] = useState('');
  const [catalogArticles, setCatalogArticles] = useState<ConsumableArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [step, setStep] = useState(1);
  const [consumableTypes, setConsumableTypes] = useState<ConsumableType[]>([]);
  const [consumableArticles, setConsumableArticles] = useState<ConsumableArticle[]>([]);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [orgDirections, setOrgDirections] = useState<{ code: string; label: string }[]>([]);
  const [orgServices, setOrgServices] = useState<{ code: string; label: string }[]>([]);
  const [ecoles, setEcoles] = useState<{ id: number; nom: string; type: string }[]>([]);
  const [serviceIsEcole, setServiceIsEcole] = useState(false);
  const [selectedType, setSelectedType] = useState<number | null>(null);
  const [editingArticle, setEditingArticle] = useState<ConsumableArticle | null>(null);
  const [showCatalogForm, setShowCatalogForm] = useState(false);
  const [allCatalogDesignations, setAllCatalogDesignations] = useState<string[]>([]);
  const [catalogImageUploading, setCatalogImageUploading] = useState(false);
  const [designations, setDesignations] = useState<string[]>([]);
  const [designationImages, setDesignationImages] = useState<Record<string, { image_path: string }>>({});
const [adminTab, setAdminTab] = useState<'demandes' | 'commander' | 'commandees' | 'a_archiver' | 'archivees'>('demandes');
  const [uploadingFor, setUploadingFor] = useState<number | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [uploadTargetId, setUploadTargetId] = useState<number | null>(null);
const [selectedDesignation, setSelectedDesignation] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (saved) {
        const data = JSON.parse(saved);
        return data.selectedDesignation || '';
      }
      return '';
    } catch { return ''; }
  });
  const [selectedTypeId, setSelectedTypeId] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (saved) {
        const data = JSON.parse(saved);
        return data.selectedTypeId || 0;
      }
      return 0;
    } catch { return 0; }
  });
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (saved) {
        const data = JSON.parse(saved);
        return Array.isArray(data) ? data : (data.cart || []);
      }
      return [];
    } catch { return []; }
  });

  const [formData, setFormData] = useState({
    date_commande: new Date().toISOString().split('T')[0],
    direction: '',
    service: '',
    nom_referent: user?.username || '',
    tel_complet: '',
  });

  const [catalogFormData, setCatalogFormData] = useState({
    type_id: 0,
    designation: '',
    article: '',
    code_fabricant: '',
    ref_commande: '',
    stock: ''
  });

  useEffect(() => {
    const data = { cart, selectedTypeId, selectedDesignation };
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(data));
  }, [cart, selectedTypeId, selectedDesignation]);

  useEffect(() => {
    if (token) {
      loadTypes();
      loadRequests();
      loadOrgDirections();
      loadEcoles();
    }
  }, [token]);

  useEffect(() => {
    if (activeTab === 'catalog' && token) {
      loadCatalogArticles();
    }
  }, [activeTab, token]);

  useEffect(() => {
    if (token) {
      loadDesignationImages();
    }
  }, [token]);

  const loadRequests = async () => {
    try {
      const response = await axios.get('/api/consumable/requests/all', {
        headers: { Authorization: `Bearer ${token}` },
      });
      setRequests(response.data);
    } catch (error) {
      console.error('Error loading requests:', error);
    } finally {
      setLoading(false);
    }
  };

  // Ouvre l'aperçu du ticket (récapitulatif + corps modifiable) avant création.
  const openTicketDraft = async (request: ConsumableRequest) => {
    if (request.ticket_id) {
      window.open(`/tickets/${request.ticket_id}`, '_blank');
      return;
    }
    setTicketError('');
    setTicketDraft(null);
    setTicketDraftLoading(true);
    try {
      const res = await axios.get(`/api/consumable/admin/${request.id}/ticket-draft`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setTicketDraft(res.data);
    } catch (e: any) {
      alert(e.response?.data?.error || e.response?.data?.message || 'Impossible de préparer le ticket');
    } finally {
      setTicketDraftLoading(false);
    }
  };

  const closeTicketDraft = () => {
    if (ticketCreating) return;
    setTicketDraft(null);
    setTicketError('');
  };

  const confirmCreateTicket = async () => {
    if (!ticketDraft) return;
    setTicketCreating(true);
    setTicketError('');
    try {
      const res = await axios.post(
        `/api/consumable/admin/${ticketDraft.request_id}/create-ticket`,
        { title: ticketDraft.title, content: ticketDraft.content },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const ticketId = res.data?.ticket_id;
      setTicketDraft(null);
      await loadRequests();
      if (ticketId) window.open(`/tickets/${ticketId}`, '_blank');
    } catch (e: any) {
      setTicketError(e.response?.data?.error || e.response?.data?.message || 'Impossible de créer le ticket');
    } finally {
      setTicketCreating(false);
    }
  };

  const openRequestDocument = (doc: NonNullable<ConsumableRequest['documents']>[number]) => {
    if (doc.kind === 'email' || doc.kind === 'ar_reply') {
      setViewerDocId(doc.id);
      return;
    }
    const version = doc.version || 1;
    openAttachmentViewer({
      url: `/api/documents/${doc.id}/versions/${version}/content?mode=inline&token=${encodeURIComponent(token || '')}`,
      name: doc.original_name || doc.title,
      mime: doc.mimetype || undefined,
    });
  };

  const pickAttachmentsFor = (requestId: number) => {
    setUploadTargetId(requestId);
    uploadInputRef.current?.click();
  };

  const handleAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !uploadTargetId) return;
    const requestId = uploadTargetId;
    setUploadingFor(requestId);
    try {
      const fd = new FormData();
      files.forEach(f => fd.append('files', f));
      await axios.post(`/api/consumable/admin/${requestId}/attachments`, fd, {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' },
      });
      await loadRequests();
      setAdminTab('a_archiver');
    } catch (err: any) {
      alert(err.response?.data?.error || 'Impossible d\'ajouter les pièces jointes');
    } finally {
      setUploadingFor(null);
      setUploadTargetId(null);
    }
  };

  const handleSendAr = async (request: ConsumableRequest) => {
    try {
      const res = await axios.post(`/api/consumable/admin/${request.id}/send-ar`, {}, {
        headers: { Authorization: `Bearer ${token}` },
      });
      alert(`AR envoyé à ${request.email || 'l\'école'}.\nCode de suivi : ${res.data?.code || '—'}`);
      await loadRequests();
    } catch (err: any) {
      alert(err.response?.data?.error || 'Impossible d\'envoyer l\'AR');
    }
  };

  const loadTypes = async () => {
    try {
      setError('');
      const response = await axios.get('/api/consumable/types', {
        headers: { Authorization: `Bearer ${token}` },
      });
      setConsumableTypes(response.data);
    } catch (error: any) {
      const errorMsg = error.response?.data?.message || 'Erreur lors du chargement des types';
      setError(errorMsg);
    }
  };

  const loadCatalogArticles = async () => {
    try {
      setError('');
      const response = await axios.get('/api/consumable/admin/catalog/all', {
        headers: { Authorization: `Bearer ${token}` }
      });
      setCatalogArticles(response.data);
      const uniqueDesignations = Array.from(new Set(response.data.map((article: ConsumableArticle) => article.designation).filter(Boolean)));
      setAllCatalogDesignations(uniqueDesignations as string[]);
    } catch (err: any) {
      const errorMsg = err.response?.data?.error || 'Erreur lors du chargement du catalogue';
      setError(errorMsg);
    }
  };

  const loadDesignations = async (typeId: number) => {
    try {
      setError('');
      const response = await axios.get(`/api/consumable/designations/${typeId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setDesignations(response.data);
    } catch (error: any) {
      const errorMsg = error.response?.data?.error || 'Erreur lors du chargement des désignations';
      setError(errorMsg);
    }
  };

  const loadConsumableArticles = async (typeId: number, designation?: string) => {
    try {
      setError('');
      const url = designation
        ? `/api/consumable/articles/${typeId}?designation=${encodeURIComponent(designation)}`
        : `/api/consumable/articles/${typeId}`;
      const response = await axios.get(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setConsumableArticles(response.data);
    } catch (error: any) {
      const errorMsg = error.response?.data?.error || 'Erreur lors du chargement des articles';
      setError(errorMsg);
    }
  };

  // Code SIIM de la DSALE (Direction Scolarité Accueils Loisirs)
  const DSALE_CODE = 'BG';

  const loadOrgDirections = async () => {
    try {
      const res = await axios.get('/api/consumable/org-directions', {
        headers: { Authorization: `Bearer ${token}` }
      });
      setOrgDirections(res.data);
    } catch (e) {
      console.error('Error loading directions:', e);
    }
  };

  const loadEcoles = async () => {
    try {
      const res = await axios.get('/api/consumable/ecoles', {
        headers: { Authorization: `Bearer ${token}` }
      });
      setEcoles(res.data);
    } catch (e) {
      console.error('Error loading écoles:', e);
    }
  };

  const loadOrgServices = async (directionLabel: string, dirs?: { code: string; label: string }[]) => {
    if (!directionLabel) { setOrgServices([]); return; }
    try {
      const list = dirs || orgDirections;
      const dir = list.find(d => d.label === directionLabel);
      if (!dir) { setOrgServices([]); return; }
      const res = await axios.get(`/api/consumable/org-services/${encodeURIComponent(dir.code)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setOrgServices(res.data);
    } catch (e) {
      console.error('Error loading services:', e);
    }
  };

  const loadADUserInfo = async () => {
    try {
      const response = await axios.get('/api/ad/my-info', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const { service, direction } = response.data;
      // AD returns text labels — set direction only if it matches a known direction
      if (direction) {
        const matched = orgDirections.find(d =>
          d.label.toLowerCase() === direction.toLowerCase()
        );
        if (matched) {
          setFormData(prev => ({ ...prev, direction: matched.label, service: '' }));
          // Load services for that direction
          const svcRes = await axios.get(`/api/consumable/org-services/${encodeURIComponent(matched.code)}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          setOrgServices(svcRes.data);
          if (service) {
            const matchedSvc = svcRes.data.find((s: any) =>
              s.label.toLowerCase() === service.toLowerCase()
            );
            if (matchedSvc) {
              setFormData(prev => ({ ...prev, direction: matched.label, service: matchedSvc.label }));
            }
          }
        }
      }
    } catch (error) {
      console.error('Error loading AD info:', error);
    }
  };

  const loadDesignationImages = async () => {
    try {
      // Route non-admin : la désignation/imprimante est choisie par n'importe
      // quel agent créant une demande, pas seulement les admins consommables
      // (cf. /admin/images/all, réservé à la page d'administration).
      const response = await axios.get('/api/consumable/images', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const imagesMap: Record<string, { image_path: string }> = {};
      response.data.forEach((img: any) => {
        imagesMap[img.designation] = { image_path: img.image_path };
      });
      setDesignationImages(imagesMap);
    } catch (error) {
      console.error('Error loading images:', error);
    }
  };

  const [editRequest, setEditRequest] = useState<ConsumableRequest | null>(null);
  const [editForm, setEditForm] = useState<Record<string, any>>({});
  const [editQty, setEditQty] = useState<Record<number, number>>({});
  const [editSaving, setEditSaving] = useState(false);

  const openEditRequest = (r: ConsumableRequest) => {
    setEditRequest(r);
    setEditForm({
      nom_referent: r.nom_referent || '', email: r.email || '', tel_complet: r.tel_complet || '',
      direction: r.direction || '', service: r.service || '', user_comment: r.user_comment || '',
      order_number: r.order_number || '', tier: r.tier || '',
      total_amount_ttc: r.total_amount_ttc ?? '', is_school: !!r.is_school,
    });
    setEditQty(Object.fromEntries((r.articles || []).map(a => [a.id, a.quantite])));
  };

  const handleSaveEditRequest = async () => {
    if (!editRequest) return;
    setEditSaving(true);
    try {
      const body: Record<string, any> = { ...editForm, articles: (editRequest.articles || []).map(a => ({ id: a.id, quantite: editQty[a.id] ?? a.quantite })) };
      if (editRequest.status !== 'ordered') { delete body.order_number; delete body.tier; delete body.total_amount_ttc; delete body.is_school; }
      await axios.put(`/api/consumable/admin/${editRequest.id}/info`, body, { headers: { Authorization: `Bearer ${token}` } });
      setEditRequest(null);
      loadRequests();
    } catch (error: any) {
      setError(error.response?.data?.error || 'Erreur lors de la modification');
    } finally {
      setEditSaving(false);
    }
  };

  const handleValidateRequest = async (requestId: number) => {
    try {
      await axios.put(`/api/consumable/admin/${requestId}/status`, { status: 'approved' }, {
        headers: { Authorization: `Bearer ${token}` },
      });
      loadRequests();
    } catch (error: any) {
      setError(error.response?.data?.error || 'Erreur lors de la validation');
    }
  };

  const handleDeleteRequest = async (requestId: number) => {
    const request = requests.find(r => r.id === requestId);
    const reserved = request && !request.archived && ['pending', 'approved'].includes(request.status)
      ? (request.articles || []).reduce((sum, a) => sum + (a.quantite_stock || 0), 0)
      : 0;
    const note = reserved ? `\n${reserved} unité(s) prise(s) dans le stock y seront remises.` : '';
    if (!window.confirm(`Êtes-vous sûr de vouloir supprimer cette demande ?${note}`)) return;
    try {
      await axios.delete(`/api/consumable/admin/${requestId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      loadRequests();
    } catch (error: any) {
      setError(error.response?.data?.error || 'Erreur lors de la suppression');
    }
  };

  const handleArchiveRequest = async (requestId: number) => {
    if (!window.confirm('Archiver cette demande ?')) return;
    try {
      await axios.post(`/api/consumable/admin/${requestId}/archive`, {}, {
        headers: { Authorization: `Bearer ${token}` },
      });
      loadRequests();
    } catch (error: any) {
      setError(error.response?.data?.error || 'Erreur lors de l\'archivage');
    }
  };

  const handleUnarchiveRequest = async (requestId: number) => {
    if (!window.confirm('Désarchiver cette demande ?')) return;
    try {
      await axios.post(`/api/consumable/admin/${requestId}/unarchive`, {}, {
        headers: { Authorization: `Bearer ${token}` },
      });
      loadRequests();
    } catch (error: any) {
      setError(error.response?.data?.error || 'Erreur lors du désarchivage');
    }
  };

  const isSkipPrinterType = (typeName: string) => {
    const upper = typeName.toUpperCase();
    return upper.includes('DIVERS') || upper.includes('MONO');
  };

  const handleTypeSelect = async (type: ConsumableType) => {
    setSelectedTypeId(type.id);
    const skip = isSkipPrinterType(type.display_name || type.name);
    if (skip) {
      setSelectedDesignation('');
      await loadConsumableArticles(type.id);
      setStep(4);
    } else {
      await loadDesignations(type.id);
      setSelectedDesignation('');
      setStep(3);
    }
  };

  const handleDesignationSelect = async (designation: string) => {
    setSelectedDesignation(designation);
    await loadConsumableArticles(selectedTypeId, designation);
    setStep(4);
  };

  const selectedTypeName = consumableTypes.find(t => t.id === selectedTypeId)?.display_name || '';
  const currentTypeSkipsPrinter = isSkipPrinterType(selectedTypeName);

  const addToCart = (article: ConsumableArticle, quantite: number) => {
    if (quantite <= 0) return;
    setCart(prev => {
      const existing = prev.find(item => item.catalogId === article.id);
      if (existing) {
        return prev.map(item =>
          item.catalogId === article.id ? { ...item, quantite: item.quantite + quantite } : item
        );
      }
      return [...prev, {
        catalogId: article.id,
        designation: article.designation || '',
        article: article.article,
        codeFabricant: article.code_fabricant || '',
        refCommande: article.ref_commande || '',
        quantite,
      }];
    });
  };

  const removeFromCart = (catalogId: number) => {
    setCart(prev => prev.filter(item => item.catalogId !== catalogId));
  };

  const updateCartQuantity = (catalogId: number, quantite: number) => {
    if (quantite <= 0) {
      removeFromCart(catalogId);
      return;
    }
    setCart(prev => prev.map(item =>
      item.catalogId === catalogId ? { ...item, quantite } : item
    ));
  };

  const clearCart = () => {
    setCart([]);
  };

  const cartTotalItems = cart.reduce((sum, item) => sum + item.quantite, 0);

  const handleSubmit = async () => {
    if (cart.length === 0) {
      setError('Votre panier est vide');
      return;
    }

    const articles = cart.map(item => ({
      id: item.catalogId,
      quantite: item.quantite,
    }));

    try {
      setError('');
      await axios.post('/api/consumable/requests', {
        date_commande: formData.date_commande,
        direction: formData.direction,
        service: formData.service,
        nom_referent: formData.nom_referent,
        tel_complet: formData.tel_complet,
        type_id: selectedTypeId,
        articles,
      }, {
        headers: { Authorization: `Bearer ${token}` },
      });

      alert('Demande créée avec succès');
      setShowForm(false);
      setStep(1);
      clearCart();
      setSelectedTypeId(0);
      setSelectedDesignation('');
      setFormData({
        date_commande: new Date().toISOString().split('T')[0],
        direction: '',
        service: '',
        nom_referent: user?.username || '',
        tel_complet: '',
      });
      loadRequests();
    } catch (error: any) {
      const errorMsg = error.response?.data?.error || 'Erreur lors de la création de la demande';
      setError(errorMsg);
    }
  };

  const resetForm = () => {
    setShowForm(false);
    setStep(1);
    clearCart();
    setSelectedTypeId(0);
    setSelectedDesignation('');
    setFormData({
      date_commande: new Date().toISOString().split('T')[0],
      direction: '',
      service: '',
      nom_referent: user?.username || '',
      tel_complet: '',
    });
  };

  const filteredCatalogArticles = catalogArticles.filter(article => {
    const matchesSearch = article.article.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         article.code_fabricant?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType = !selectedType || article.type_id === selectedType;
    return matchesSearch && matchesType;
  });

  const handleAddCatalogArticle = () => {
    setEditingArticle(null);
    setCatalogFormData({ type_id: selectedType || 0, designation: '', article: '', code_fabricant: '', ref_commande: '', stock: '0' });
    setShowCatalogForm(true);
  };

  const handleEditCatalogArticle = (article: ConsumableArticle) => {
    setEditingArticle(article);
    setCatalogFormData({
      type_id: article.type_id || 0,
      designation: article.designation || '',
      article: article.article,
      code_fabricant: article.code_fabricant || '',
      ref_commande: article.ref_commande || '',
      stock: String(article.stock ?? 0)
    });
    setShowCatalogForm(true);
  };

  const handleSaveCatalogArticle = async () => {
    // Certains articles "DIVERS" (ex. CD-R, DVD+R) n'ont pas de nom d'article
    // distinct de leur désignation — le nom complet vit alors uniquement dans
    // la désignation. On exige donc l'un des deux, pas systématiquement l'article
    // (cf. backend consommables.controller.js#addArticle/updateArticle).
    if (!catalogFormData.type_id || (!catalogFormData.article.trim() && !catalogFormData.designation.trim())) {
      setError('Le type et (la désignation ou l\'article) sont requis');
      return;
    }
    try {
      setError('');
      if (editingArticle) {
        // Le stock n'est envoyé que s'il a été modifié, pour ne pas écraser un prélèvement.
        const payload = catalogFormData.stock === String(editingArticle.stock ?? 0)
          ? { ...catalogFormData, stock: undefined }
          : catalogFormData;
        await axios.put(`/api/consumable/admin/catalog/${editingArticle.id}`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
        alert('Article mis à jour');
      } else {
        await axios.post('/api/consumable/admin/catalog/add', catalogFormData, {
          headers: { Authorization: `Bearer ${token}` }
        });
        alert('Article ajouté');
      }
      setShowCatalogForm(false);
      setEditingArticle(null);
      setCatalogFormData({ type_id: 0, designation: '', article: '', code_fabricant: '', ref_commande: '', stock: '' });
      loadCatalogArticles();
    } catch (err: any) {
      const errorMsg = err.response?.data?.error || 'Erreur lors de la sauvegarde';
      setError(errorMsg);
    }
  };

  // Upload/remplacement de l'image d'imprimante depuis la modale d'un article
  // de catalogue — même endpoint que l'onglet Images (l'image est rattachée à
  // la désignation, pas à l'article ; ON CONFLICT (designation) côté serveur
  // remplace donc l'image existante si la désignation en avait déjà une).
  const handleCatalogImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !catalogFormData.designation.trim()) return;
    try {
      setCatalogImageUploading(true);
      setError('');
      const fd = new FormData();
      fd.append('image', file);
      fd.append('designation', catalogFormData.designation.trim());
      const response = await axios.post('/api/consumable/admin/images/upload', fd, {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' }
      });
      setDesignationImages(prev => ({ ...prev, [catalogFormData.designation.trim()]: { image_path: response.data.data.image_path } }));
    } catch (err: any) {
      setError(err.response?.data?.error || 'Erreur lors du téléchargement de l\'image');
    } finally {
      setCatalogImageUploading(false);
      (e.target as HTMLInputElement).value = '';
    }
  };

  const handleDeleteCatalogArticle = async (articleId: number, articleName: string) => {
    if (!window.confirm(`Êtes-vous sûr de vouloir supprimer "${articleName}" ?`)) return;
    try {
      setError('');
      await axios.delete(`/api/consumable/admin/catalog/${articleId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert('Article supprimé');
      loadCatalogArticles();
    } catch (err: any) {
      const errorMsg = err.response?.data?.error || 'Erreur lors de la suppression';
      setError(errorMsg);
    }
  };

  const getStatusIcon = (status: string) => {
    switch(status) {
      case 'approved': return <CheckCircle size={16} style={{ color: '#16a34a' }} />;
      case 'ordered': return <ShoppingBag size={16} style={{ color: '#2563eb' }} />;
      case 'rejected': return <X size={16} style={{ color: '#dc2626' }} />;
      default: return <Clock size={16} style={{ color: '#d97706' }} />;
    }
  };

  const getStatusStyle = (status: string): React.CSSProperties => {
    switch(status) {
      case 'approved': return { background: '#dcfce7', color: '#15803d', border: '1px solid #86efac' };
      case 'ordered': return { background: '#dbeafe', color: '#1e40af', border: '1px solid #93c5fd' };
      case 'rejected': return { background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' };
      case 'closed': return { background: '#e2e8f0', color: '#334155', border: '1px solid #cbd5e1' };
      case 'served': return { background: '#f3e8ff', color: '#7e22ce', border: '1px solid #d8b4fe' };
      default: return { background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a' };
    }
  };

  const getStatusText = (status: string) => {
    switch(status) {
      case 'approved': return 'Approuvé';
      case 'ordered': return 'Commandé';
      case 'rejected': return 'Rejeté';
      case 'closed': return 'Clôturée (ticket)';
      case 'served': return 'Servie par le stock';
      default: return 'En attente';
    }
  };

  const stepLabels = ['Infos', 'Type', 'Imprimante', 'Articles', 'Récapitulatif'];

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--bg-color)' }}>
      <Header />

      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '20px 20px' }}>

        {/* Second nav */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginBottom: 8 }}>
          {isAdminForConsommables && (
            <div style={{ display: 'flex', gap: 4, background: 'white', borderRadius: 12, padding: 4, width: 'fit-content', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', border: '1px solid #e2e8f0' }}>
              <button
                onClick={() => { setActiveTab('catalog'); setSelectedType(null); setSearchTerm(''); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'catalog' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'catalog' ? 'white' : '#64748b',
                }}
              >
                <BookOpen size={16} /> Catalogue
              </button>
              <button
                onClick={() => { setActiveTab('images'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'images' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'images' ? 'white' : '#64748b',
                }}
              >
                <Image size={16} /> Images
              </button>
              <button
                onClick={() => { setActiveTab('recap'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'recap' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'recap' ? 'white' : '#64748b',
                }}
              >
                <ListChecks size={16} /> Récap
              </button>
              <button
                onClick={() => { setActiveTab('managers'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'managers' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'managers' ? 'white' : '#64748b',
                }}
              >
                <User size={16} /> Responsables
              </button>
            </div>
          )}
        </div>

        {/* Page Header + Nouvelle demande */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
            <div style={{
              width: 56, height: 56, borderRadius: 14,
              background: 'linear-gradient(135deg, #003366, #0055a4)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(0,51,102,0.25)'
            }}>
              <Package size={28} color="white" />
            </div>
            <div>
              <h1 style={{ fontSize: 28, fontWeight: 800, color: 'var(--secondary-color)', margin: 0 }}>
                Gestion des Consommables
              </h1>
              <p style={{ color: '#64748b', margin: '4px 0 0', fontSize: 15 }}>
                Commandez et gérez vos consommables informatiques
              </p>
            </div>
          </div>
          {activeTab === 'requests' && !showForm && (
            <div style={{ display: 'flex', gap: 12 }}>
              <button
                onClick={() => { loadTypes(); loadDesignationImages(); loadADUserInfo(); setShowForm(true); setStep(1); setSelectedTypeId(0); setSelectedDesignation(''); setFormData({ date_commande: new Date().toISOString().split('T')[0], direction: '', service: '', nom_referent: user?.username || '', tel_complet: '' }); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  background: 'var(--primary-color)', color: 'white',
                  border: 'none', borderRadius: 10, padding: '12px 24px',
                  fontSize: 15, fontWeight: 700, cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(227,6,19,0.3)',
                  transition: 'all 0.2s'
                }}
                onMouseEnter={e => (e.currentTarget.style.background = '#c40510')}
                onMouseLeave={e => (e.currentTarget.style.background = 'var(--primary-color)')}
              >
                <Plus size={20} />
                Nouvelle demande
              </button>
              {cart.length > 0 && (
                <button
                  onClick={() => { setShowForm(true); setStep(5); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    background: 'var(--secondary-color)', color: 'white',
                    border: 'none', borderRadius: 10, padding: '12px 24px',
                    fontSize: 15, fontWeight: 700, cursor: 'pointer',
                    boxShadow: '0 4px 12px rgba(0,51,102,0.3)',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#002244')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'var(--secondary-color)')}
                >
                  <ShoppingCart size={20} />
                  Panier ({cartTotalItems})
                </button>
              )}
            </div>
          )}
        </div>

        {/* Error */}
        {error && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10,
            background: '#fff5f5', border: '1px solid #fecaca',
            borderRadius: 10, padding: '12px 16px', marginBottom: 16,
            color: '#991b1b', fontSize: 14
          }}>
            <AlertCircle size={18} style={{ flexShrink: 0, color: '#dc2626' }} />
            <span>{error}</span>
            <button onClick={() => setError('')} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626' }}>
              <X size={16} />
            </button>
          </div>
        )}

        {/* Tabs (admin only) */}
        {isAdminForConsommables && (() => {
          const demandesCount = requests.filter(r => !r.archived && r.status === 'pending').length;
          const aCommanderCount = requests.filter(r => !r.archived && r.status === 'approved').length;
          const commandeesCount = requests.filter(r => !r.archived && r.status === 'ordered' && !r.to_archive).length;
          const aArchiverCount = requests.filter(r => !r.archived && r.to_archive).length;
          const archiveesCount = requests.filter(r => r.archived).length;

          return (
            <div style={{ display: 'flex', gap: 4, marginBottom: 16, background: 'white', borderRadius: 12, padding: 4, width: 'fit-content', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', border: '1px solid #e2e8f0' }}>
              <button
                onClick={() => { setActiveTab('requests'); setStep(1); setShowForm(false); setAdminTab('demandes'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'requests' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'requests' ? 'white' : '#64748b',
                  position: 'relative'
                }}
              >
                <Package size={16} /> Demandes
                {demandesCount > 0 && (
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: 'var(--primary-color)', color: 'white',
                    borderRadius: '50%', width: 22, height: 22, fontSize: 12, fontWeight: 700
                  }}>
                    {demandesCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => { setActiveTab('requests'); setShowForm(false); setAdminTab('commander'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'requests' && adminTab === 'commander' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'requests' && adminTab === 'commander' ? 'white' : '#64748b',
                  position: 'relative'
                }}
              >
                <ShoppingBag size={16} /> À commander
                {aCommanderCount > 0 && (
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: 'var(--primary-color)', color: 'white',
                    borderRadius: '50%', width: 22, height: 22, fontSize: 12, fontWeight: 700
                  }}>
                    {aCommanderCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => { setActiveTab('requests'); setShowForm(false); setAdminTab('commandees'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'requests' && adminTab === 'commandees' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'requests' && adminTab === 'commandees' ? 'white' : '#64748b',
                  position: 'relative'
                }}
              >
                <CheckCircle size={16} /> Commandées
                {commandeesCount > 0 && (
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: 'var(--primary-color)', color: 'white',
                    borderRadius: '50%', width: 22, height: 22, fontSize: 12, fontWeight: 700
                  }}>
                    {commandeesCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => { setActiveTab('requests'); setShowForm(false); setAdminTab('a_archiver'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'requests' && adminTab === 'a_archiver' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'requests' && adminTab === 'a_archiver' ? 'white' : '#64748b',
                  position: 'relative'
                }}
              >
                <FolderArchive size={16} /> À archiver
                {aArchiverCount > 0 && (
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: 'var(--primary-color)', color: 'white',
                    borderRadius: '50%', width: 22, height: 22, fontSize: 12, fontWeight: 700
                  }}>
                    {aArchiverCount}
                  </span>
                )}
              </button>
              <button
                onClick={() => { setActiveTab('requests'); setShowForm(false); setAdminTab('archivees'); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 20px', borderRadius: 8, fontWeight: 600, fontSize: 14,
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: activeTab === 'requests' && adminTab === 'archivees' ? 'var(--secondary-color)' : 'transparent',
                  color: activeTab === 'requests' && adminTab === 'archivees' ? 'white' : '#64748b',
                  position: 'relative'
                }}
              >
                <Archive size={16} /> Archivées
                {archiveesCount > 0 && (
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: 'var(--primary-color)', color: 'white',
                    borderRadius: '50%', width: 22, height: 22, fontSize: 12, fontWeight: 700
                  }}>
                    {archiveesCount}
                  </span>
                )}
              </button>
            </div>
          );
        })()}

        {/* =================== REQUESTS TAB =================== */}
        {activeTab === 'requests' && (
          <>{/* New request button moved to page header above */}

            {/* ---- FORM ---- */}
            {showForm && (
              <div style={{
                background: 'white', borderRadius: 16, boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                border: '1px solid #e2e8f0', padding: 32, marginBottom: 28
              }}>
                {/* Step indicator */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 28 }}>
                  {stepLabels.map((label, idx) => {
                    const n = idx + 1;
                    return (
                      <React.Fragment key={n}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: n <= step && n < 5 ? 'pointer' : 'default' }}
                          onClick={() => { if (n <= step && n < 5) setStep(n); }}
                        >
                          <div style={{
                            width: 32, height: 32, borderRadius: '50%',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontWeight: 700, fontSize: 14,
                            background: step >= n ? (n === 5 ? '#16a34a' : 'var(--secondary-color)') : '#e2e8f0',
                            color: step >= n ? 'white' : '#94a3b8',
                          }}>
                            {n === 5 ? <CheckCircle size={16} /> : n}
                          </div>
                          <span style={{ fontSize: 12, fontWeight: 600, color: step >= n ? 'var(--secondary-color)' : '#94a3b8', display: 'none' }}>
                            {label}
                          </span>
                        </div>
                        {n < 5 && <div style={{ flex: 1, height: 2, background: step > n ? 'var(--secondary-color)' : '#e2e8f0', borderRadius: 2, minWidth: 20 }} />}
                      </React.Fragment>
                    );
                  })}
                </div>

                {/* STEP 1 — Informations Personnelles */}
                {step === 1 && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
                      <User size={22} style={{ color: 'var(--secondary-color)' }} />
                      <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--secondary-color)', margin: 0 }}>
                        Informations Personnelles
                      </h2>
                    </div>
                    <p style={{ color: '#64748b', fontSize: 14, margin: '0 0 24px' }}>
                      Renseignez vos informations pour la commande
                    </p>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 24 }}>
                      <div>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                          <Calendar size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                          Date de Commande
                        </label>
                        <input
                          type="date"
                          value={formData.date_commande}
                          onChange={e => setFormData({ ...formData, date_commande: e.target.value })}
                          style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }}
                          onFocus={e => (e.target.style.borderColor = 'var(--secondary-color)')}
                          onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                          <Building2 size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                          Direction <span style={{ color: '#dc2626' }}>*</span>
                        </label>
                        <select
                          value={formData.direction}
                          onChange={e => {
                            const label = e.target.value;
                            const dir = orgDirections.find(d => d.label === label);
                            const isDSALE = dir?.code === DSALE_CODE;
                            setFormData({ ...formData, direction: label, service: '' });
                            setOrgServices([]);
                            setServiceIsEcole(false);
                            if (label) loadOrgServices(label);
                            // Si DSALE, le mode école sera activable depuis le select service
                            void isDSALE;
                          }}
                          style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box', background: 'white', color: formData.direction ? '#1e293b' : '#94a3b8' }}
                          onFocus={e => (e.target.style.borderColor = 'var(--secondary-color)')}
                          onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
                        >
                          <option value="">-- Sélectionner une direction --</option>
                          {orgDirections.map(d => (
                            <option key={d.code} value={d.label}>{d.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                          Service <span style={{ color: '#dc2626' }}>*</span>
                          {/* Bouton bascule école pour la DSALE */}
                          {orgDirections.find(d => d.label === formData.direction)?.code === DSALE_CODE && (
                            <button
                              type="button"
                              onClick={() => { setServiceIsEcole(v => !v); setFormData(prev => ({ ...prev, service: '' })); }}
                              style={{ marginLeft: 10, padding: '2px 10px', fontSize: 11, fontWeight: 700, border: `1.5px solid ${serviceIsEcole ? '#f97316' : '#e2e8f0'}`, borderRadius: 20, background: serviceIsEcole ? '#fff7ed' : 'white', color: serviceIsEcole ? '#f97316' : '#64748b', cursor: 'pointer' }}
                            >
                              🏫 {serviceIsEcole ? 'Mode école actif' : 'Service = une école ?'}
                            </button>
                          )}
                        </label>

                        {serviceIsEcole ? (
                          /* Mode école : groupé par type */
                          <select
                            value={formData.service}
                            onChange={e => setFormData({ ...formData, service: e.target.value })}
                            style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #f97316', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box', background: 'white', color: formData.service ? '#1e293b' : '#94a3b8' }}
                            onFocus={e => (e.target.style.borderColor = '#f97316')}
                            onBlur={e => (e.target.style.borderColor = '#f97316')}
                          >
                            <option value="">-- Sélectionner une école --</option>
                            <optgroup label="Écoles Maternelles">
                              {ecoles.filter(e => e.type === 'Maternelle').map(e => (
                                <option key={e.id} value={e.nom}>{e.nom}</option>
                              ))}
                            </optgroup>
                            <optgroup label="Écoles Élémentaires">
                              {ecoles.filter(e => e.type === 'Elémentaire' || e.type === 'Élémentaire').map(e => (
                                <option key={e.id} value={e.nom}>{e.nom}</option>
                              ))}
                            </optgroup>
                          </select>
                        ) : (
                          /* Mode normal : services de la direction */
                          <select
                            value={formData.service}
                            onChange={e => setFormData({ ...formData, service: e.target.value })}
                            disabled={!formData.direction || orgServices.length === 0}
                            style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box', background: (!formData.direction || orgServices.length === 0) ? '#f8fafc' : 'white', color: formData.service ? '#1e293b' : '#94a3b8', cursor: (!formData.direction || orgServices.length === 0) ? 'not-allowed' : 'default' }}
                            onFocus={e => (e.target.style.borderColor = 'var(--secondary-color)')}
                            onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
                          >
                            <option value="">
                              {!formData.direction ? '-- Sélectionner d\'abord une direction --' : orgServices.length === 0 ? 'Chargement...' : '-- Sélectionner un service --'}
                            </option>
                            {orgServices.map(s => (
                              <option key={s.code} value={s.label}>{s.label}</option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                          Nom du Référent
                        </label>
                        <input
                          type="text"
                          value={formData.nom_referent}
                          onChange={e => setFormData({ ...formData, nom_referent: e.target.value })}
                          style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }}
                          onFocus={e => (e.target.style.borderColor = 'var(--secondary-color)')}
                          onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
                        />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                          <Phone size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                          Téléphone
                        </label>
                        <input
                          type="tel"
                          placeholder="ex: 01 23 45 67 89"
                          value={formData.tel_complet}
                          onChange={e => setFormData({ ...formData, tel_complet: e.target.value })}
                          style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }}
                          onFocus={e => (e.target.style.borderColor = 'var(--secondary-color)')}
                          onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
                      <button
                        onClick={() => { setShowForm(false); setStep(1); }}
                        style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14 }}
                      >
                        Annuler
                      </button>
                      <button
                        onClick={() => setStep(2)}
                        style={{
                          padding: '10px 24px', border: 'none', borderRadius: 8,
                          background: 'var(--secondary-color)', color: 'white',
                          cursor: 'pointer', fontWeight: 700, fontSize: 14,
                          display: 'flex', alignItems: 'center', gap: 8
                        }}
                      >
                        Suivant <ArrowRight size={16} />
                      </button>
                    </div>
                  </>
                )}

                {/* STEP 2 — Type de Consommable */}
                {step === 2 && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
                      <Tag size={22} style={{ color: 'var(--secondary-color)' }} />
                      <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--secondary-color)', margin: 0 }}>
                        Type de Consommable
                      </h2>
                    </div>
                    <p style={{ color: '#64748b', fontSize: 14, margin: '0 0 24px' }}>Choisissez la catégorie de consommable</p>

                    {consumableTypes.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                        <Tag size={40} style={{ display: 'block', margin: '0 auto 12px', opacity: 0.4 }} />
                        <p style={{ margin: 0, fontWeight: 600 }}>Aucun type disponible</p>
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginBottom: 24 }}>
                        {consumableTypes.map(type => {
                          const TypeIcon = getConsumableTypeIcon(type.display_name || type.name);
                          return (
                            <button
                              key={type.id}
                              onClick={() => handleTypeSelect(type)}
                              style={{
                                padding: '18px 20px', border: '2px solid #e2e8f0', borderRadius: 12,
                                background: 'white', textAlign: 'left', cursor: 'pointer',
                                transition: 'all 0.2s', fontFamily: 'inherit'
                              }}
                              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--secondary-color)'; e.currentTarget.style.background = '#f0f5ff'; }}
                              onMouseLeave={e => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.background = 'white'; }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <div style={{ width: 36, height: 36, borderRadius: 8, background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <TypeIcon size={18} style={{ color: 'var(--secondary-color)' }} />
                                </div>
                                <div>
                                  <p style={{ margin: 0, fontWeight: 700, fontSize: 14, color: '#1e293b' }}>{type.display_name}</p>
                                  <p style={{ margin: '2px 0 0', fontSize: 12, color: '#94a3b8' }}>Sélectionner →</p>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 12 }}>
                      <button
                        onClick={() => setStep(1)}
                        style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <ChevronLeft size={16} /> Précédent
                      </button>
                    </div>
                  </>
                )}

                {/* STEP 3 — Choix de l'imprimante / désignation */}
                {step === 3 && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
                      <Printer size={22} style={{ color: 'var(--secondary-color)' }} />
                      <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--secondary-color)', margin: 0 }}>
                        Choisir l'Imprimante
                      </h2>
                    </div>
                    <p style={{ color: '#64748b', fontSize: 14, margin: '0 0 24px' }}>
                      Sélectionnez le modèle d'imprimante pour voir ses consommables
                    </p>

                    {designations.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                        <Printer size={40} style={{ display: 'block', margin: '0 auto 12px', opacity: 0.4 }} />
                        <p style={{ margin: 0, fontWeight: 600 }}>Aucune imprimante trouvée pour ce type</p>
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12, marginBottom: 24 }}>
                        {designations.map(designation => {
                          const image = designationImages[designation];
                          return (
                            <button
                              key={designation}
                              onClick={() => handleDesignationSelect(designation)}
                              style={{
                                padding: '16px', border: '2px solid #e2e8f0', borderRadius: 12,
                                background: 'white', textAlign: 'left', cursor: 'pointer',
                                transition: 'all 0.2s', fontFamily: 'inherit'
                              }}
                              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--secondary-color)'; e.currentTarget.style.background = '#f0f5ff'; }}
                              onMouseLeave={e => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.background = 'white'; }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                {image ? (
                                  <img src={resolveDesignationImageUrl(image.image_path)} alt={designation}
                                    style={{ width: 48, height: 48, objectFit: 'contain', borderRadius: 6, flexShrink: 0 }}
                                    onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                  />
                                ) : (
                                  <div style={{ width: 48, height: 48, borderRadius: 8, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                    <Printer size={24} style={{ color: '#94a3b8' }} />
                                  </div>
                                )}
                                <div>
                                  <p style={{ margin: 0, fontWeight: 700, fontSize: 13, color: '#1e293b', lineHeight: '1.3' }}>{designation}</p>
                                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--secondary-color)', fontWeight: 600 }}>Voir les consommables →</p>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between' }}>
                      <button
                        onClick={() => setStep(2)}
                        style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <ChevronLeft size={16} /> Précédent
                      </button>
                      {cart.length > 0 && (
                        <button
                          onClick={() => setStep(5)}
                          style={{
                            padding: '10px 20px', border: 'none', borderRadius: 8,
                            background: '#16a34a', color: 'white', cursor: 'pointer',
                            fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8
                          }}
                        >
                          <ShoppingBag size={16} /> Voir le panier ({cartTotalItems})
                        </button>
                      )}
                    </div>
                  </>
                )}

                {/* STEP 4 — Articles */}
                {step === 4 && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
                          <Package size={22} style={{ color: 'var(--secondary-color)' }} />
                          <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--secondary-color)', margin: 0 }}>
                            Consommables
                          </h2>
                        </div>
                        <p style={{ color: '#64748b', fontSize: 14, margin: '4px 0 0' }}>
                          {currentTypeSkipsPrinter ? (
                            <>Type : <strong style={{ color: 'var(--secondary-color)' }}>{selectedTypeName}</strong></>
                          ) : (
                            <>Pour : <strong style={{ color: 'var(--secondary-color)' }}>{selectedDesignation}</strong></>
                          )}
                        </p>
                      </div>
                      {!currentTypeSkipsPrinter && (
                        <button
                          onClick={() => setStep(3)}
                          style={{
                            padding: '8px 16px', border: '1px solid #e2e8f0', borderRadius: 8,
                            background: 'white', color: '#64748b', cursor: 'pointer',
                            fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6
                          }}
                        >
                          <Printer size={14} /> Changer d'imprimante
                        </button>
                      )}
                    </div>

                    {consumableArticles.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '40px 20px', color: '#94a3b8' }}>
                        <Package size={40} style={{ display: 'block', margin: '0 auto 12px', opacity: 0.4 }} />
                        <p style={{ margin: 0, fontWeight: 600 }}>Aucun article trouvé</p>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 24 }}>
                        {consumableArticles.map(article => {
                          const inCartQty = cart.find(item => item.catalogId === article.id)?.quantite || 0;
                          return (
                            <ArticleRow
                              key={article.id}
                              article={article}
                              inCartQty={inCartQty}
                              onAdd={(quantity) => addToCart(article, quantity)}
                              showDesignation={currentTypeSkipsPrinter}
                            />
                          );
                        })}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                      {currentTypeSkipsPrinter ? (
                        <button
                          onClick={() => setStep(2)}
                          style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}
                        >
                          <ChevronLeft size={16} /> Autres types
                        </button>
                      ) : (
                        <button
                          onClick={() => setStep(3)}
                          style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}
                        >
                          <ChevronLeft size={16} /> Autres imprimantes
                        </button>
                      )}
                      <div style={{ display: 'flex', gap: 12 }}>
                        <button
                          onClick={() => setStep(2)}
                          style={{
                            padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8,
                            background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14
                          }}
                        >
                          Ajouter un consommable
                        </button>
                        <button
                          onClick={() => setStep(5)}
                          style={{
                            padding: '10px 24px', border: 'none', borderRadius: 8,
                            background: '#16a34a', color: 'white', cursor: 'pointer',
                            fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8
                          }}
                        >
                          <ShoppingBag size={16} /> Voir le panier ({cartTotalItems})
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {/* STEP 5 — Récapitulatif du panier */}
                {step === 5 && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
                      <ShoppingCart size={22} style={{ color: '#16a34a' }} />
                      <h2 style={{ fontSize: 20, fontWeight: 800, color: '#16a34a', margin: 0 }}>
                        Récapitulatif du Panier
                      </h2>
                    </div>
                    <p style={{ color: '#64748b', fontSize: 14, margin: '0 0 24px' }}>
                      Vérifiez votre commande avant de la valider
                    </p>

                    {/* Order summary card */}
                    <div style={{
                      background: '#f8fafc', borderRadius: 12, border: '1px solid #e2e8f0',
                      padding: 20, marginBottom: 20
                    }}>
                      <h3 style={{ margin: '0 0 12px', fontSize: 14, fontWeight: 700, color: '#374151' }}>
                        Informations de commande
                      </h3>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 13 }}>
                        <div><span style={{ color: '#94a3b8' }}>Date :</span> <strong>{frDate(formData.date_commande)}</strong></div>
                        <div><span style={{ color: '#94a3b8' }}>Direction :</span> <strong>{formatOrgName(formData.direction)}</strong></div>
                        <div><span style={{ color: '#94a3b8' }}>Service :</span> <strong>{formatOrgName(formData.service)}</strong></div>
                        <div><span style={{ color: '#94a3b8' }}>Référent :</span> <strong>{formData.nom_referent}</strong></div>
                        <div style={{ gridColumn: '1 / -1' }}><span style={{ color: '#94a3b8' }}>Téléphone :</span> <strong>{formData.tel_complet}</strong></div>
                      </div>
                    </div>

                    {cart.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '60px 20px', color: '#94a3b8' }}>
                        <ShoppingCart size={48} style={{ display: 'block', margin: '0 auto 12px', opacity: 0.3 }} />
                        <p style={{ margin: 0, fontWeight: 600 }}>Votre panier est vide</p>
                        <button
                          onClick={() => setStep(2)}
                          style={{ marginTop: 16, padding: '10px 20px', border: 'none', borderRadius: 8, background: 'var(--secondary-color)', color: 'white', cursor: 'pointer', fontWeight: 600, fontSize: 14 }}
                        >
                          Commencer mes achats
                        </button>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20, maxHeight: 400, overflowY: 'auto' }}>
                          {cart.map((item, idx) => (
                            <div key={item.catalogId} style={{
                              display: 'flex', alignItems: 'center', gap: 12,
                              padding: '12px 16px', background: 'white', border: '1px solid #e2e8f0',
                              borderRadius: 10
                            }}>
                              <div style={{
                                width: 36, height: 36, borderRadius: 8, background: '#f1f5f9',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                flexShrink: 0
                              }}>
                                <Package size={18} style={{ color: '#64748b' }} />
                              </div>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <p style={{ margin: 0, fontWeight: 700, fontSize: 13, color: '#1e293b' }}>{item.article}</p>
                                {item.designation && (
                                  <p style={{ margin: '2px 0 0', fontSize: 11, color: '#94a3b8' }}>
                                    <Printer size={10} style={{ verticalAlign: 'middle', marginRight: 2 }} />
                                    {item.designation}
                                  </p>
                                )}
                                {item.codeFabricant && (
                                  <p style={{ margin: '1px 0 0', fontSize: 11, color: '#94a3b8' }}>Réf: {item.codeFabricant}</p>
                                )}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                                <button
                                  onClick={() => updateCartQuantity(item.catalogId, item.quantite - 1)}
                                  style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #e2e8f0', background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, color: '#64748b' }}
                                >
                                  −
                                </button>
                                <span style={{ fontWeight: 700, fontSize: 15, color: '#1e293b', minWidth: 24, textAlign: 'center' }}>{item.quantite}</span>
                                <button
                                  onClick={() => updateCartQuantity(item.catalogId, item.quantite + 1)}
                                  style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #e2e8f0', background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, color: '#64748b' }}
                                >
                                  +
                                </button>
                                <button
                                  onClick={() => removeFromCart(item.catalogId)}
                                  style={{ width: 28, height: 28, borderRadius: 6, border: 'none', background: '#fee2e2', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#dc2626' }}
                                  title="Retirer"
                                >
                                  <Trash size={14} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Totals */}
                        <div style={{
                          background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 12,
                          padding: '16px 20px', marginBottom: 24, display: 'flex',
                          alignItems: 'center', justifyContent: 'space-between'
                        }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <ShoppingBag size={20} style={{ color: '#16a34a' }} />
                            <span style={{ fontWeight: 600, fontSize: 15, color: '#166534' }}>
                              Total : <strong style={{ fontSize: 18 }}>{cartTotalItems}</strong> article{cartTotalItems > 1 ? 's' : ''}
                            </span>
                          </div>
                          <button
                            onClick={clearCart}
                            style={{
                              padding: '6px 14px', border: '1px solid #fca5a5', borderRadius: 8,
                              background: 'white', color: '#dc2626', cursor: 'pointer', fontWeight: 600, fontSize: 13,
                              display: 'flex', alignItems: 'center', gap: 6
                            }}
                          >
                            <Trash size={14} /> Vider
                          </button>
                        </div>
                      </>
                    )}

                    <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between' }}>
                      <button
                        onClick={() => setStep(4)}
                        style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <ChevronLeft size={16} /> Retour
                      </button>
                      <button
                        onClick={handleSubmit}
                        disabled={cart.length === 0}
                        style={{
                          padding: '12px 32px', border: 'none', borderRadius: 8,
                          background: cart.length === 0 ? '#94a3b8' : 'var(--primary-color)',
                          color: 'white', cursor: cart.length === 0 ? 'not-allowed' : 'pointer',
                          fontWeight: 700, fontSize: 15,
                          display: 'flex', alignItems: 'center', gap: 8,
                          boxShadow: cart.length > 0 ? '0 4px 12px rgba(227,6,19,0.3)' : 'none'
                        }}
                      >
                        <CheckCircle size={18} /> Valider la Commande
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Requests list */}
            {!loading && adminTab === 'commander' && isAdminForConsommables ? (
              <ConsommablesACommander token={token!} onChanged={loadRequests} />
            ) : (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <h3 style={{ fontSize: 18, fontWeight: 700, color: 'var(--secondary-color)', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <ListChecks size={20} />
                    {adminTab === 'demandes' && 'Demandes à Valider'}
                    {adminTab === 'commander' && 'Demandes à Commander'}
                    {adminTab === 'commandees' && 'Demandes Commandées'}
                    {adminTab === 'a_archiver' && 'Demandes à Archiver'}
                    {adminTab === 'archivees' && 'Demandes Archivées'}
                  </h3>
                </div>

                {requests.length === 0 ? (
                  <div style={{
                    textAlign: 'center', padding: '60px 20px',
                    background: 'white', borderRadius: 16, border: '2px dashed #e2e8f0'
                  }}>
                    <Package size={48} style={{ display: 'block', margin: '0 auto 12px', color: '#cbd5e1' }} />
                    <p style={{ margin: '0 0 6px', fontWeight: 600, color: '#64748b' }}>Aucune demande pour le moment</p>
                    <p style={{ margin: 0, fontSize: 13, color: '#94a3b8' }}>
                      {adminTab === 'demandes' ? 'Créez votre première demande en cliquant sur le bouton ci-dessus' : 'Aucune demande archivée'}
                    </p>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {requests
                      .filter(r => {
                        if (adminTab === 'demandes') {
                          return !r.archived && r.status === 'pending';
                        } else if (adminTab === 'commander') {
                          return !r.archived && r.status === 'approved';
                        } else if (adminTab === 'commandees') {
                          return !r.archived && r.status === 'ordered' && !r.to_archive;
                        } else if (adminTab === 'a_archiver') {
                          return !r.archived && !!r.to_archive;
                        } else if (adminTab === 'archivees') {
                          return r.archived;
                        }
                        return false;
                      })
                      .map(request => (
                      <div key={request.id} style={{
                        background: 'white', borderRadius: 14, border: '1px solid #e2e8f0',
                        padding: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
                      }}>
                        {/* Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                          <div>
                            <p style={{ margin: 0, fontWeight: 700, fontSize: 15, color: '#1e293b' }}>
                              Demande n°{request.id} — {request.type_consommable}
                            </p>
                            <p style={{ margin: '2px 0 0', fontSize: 13, color: '#64748b', display: 'flex', alignItems: 'center', gap: 6 }}>
                              {formatOrgName(request.direction)} / {formatOrgName(request.service)} — {request.nom_referent}
                              <AgentPresenceBadge email={request.email} name={request.nom_referent} size={11} />
                            </p>
                            {request.email && <p style={{ margin: '2px 0 0', fontSize: 11, color: '#94a3b8' }}>{request.email}</p>}
                            {request.source === 'mail' && (
                              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 10, fontSize: 10.5, fontWeight: 800, background: '#eff6ff', color: '#1d4ed8', border: '1px solid #dbeafe' }}>
                                  <Mail size={11} /> Reçu par mail
                                </span>
                                {request.mail_subject && (
                                  <span style={{ fontSize: 11.5, color: '#64748b', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={request.mail_subject}>
                                    Objet : {request.mail_subject}
                                  </span>
                                )}
                                {request.source_document_id && (
                                  <button
                                    onClick={() => setViewerDocId(request.source_document_id!)}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 7, border: '1px solid #bfdbfe', background: '#eff6ff', color: '#1d4ed8', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                                    title="Ouvrir le message d'origine dans la visionneuse"
                                  >
                                    <Paperclip size={12} /> Voir le fichier original
                                  </button>
                                )}
                                {request.documents?.filter(d => d.kind !== 'email').map(d => (
                                  <button
                                    key={d.id}
                                    onClick={() => openRequestDocument(d)}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 7, border: '1px solid #bbf7d0', background: '#f0fdf4', color: '#15803d', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', maxWidth: 280 }}
                                    title={`Ouvrir ${d.original_name || d.title} dans la visionneuse`}
                                  >
                                    <Paperclip size={12} />
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.original_name || d.title}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end', marginBottom: 8 }}>
                              {request.archived && (
                                <span style={{ padding: '4px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0' }}>
                                  Archivé
                                </span>
                              )}
                              {!request.archived && request.to_archive && (
                                <span style={{ padding: '4px 10px', borderRadius: 20, fontSize: 11, fontWeight: 800, background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a' }}>
                                  À archiver
                                </span>
                              )}
                              {request.ar_code && (
                                <span title="Code de suivi AR" style={{ padding: '4px 10px', borderRadius: 20, fontSize: 10.5, fontWeight: 700, background: '#eff6ff', color: '#1d4ed8', border: '1px solid #dbeafe', fontFamily: 'ui-monospace, monospace' }}>
                                  {request.ar_code}
                                </span>
                              )}
                              <span style={{ padding: '5px 12px', borderRadius: 20, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, ...getStatusStyle(request.status) }}>
                                {getStatusText(request.status)}
                              </span>
                            </div>
                            <span style={{ fontSize: 12, color: '#94a3b8' }}>
                              {new Date(request.created_at).toLocaleDateString('fr-FR')}
                            </span>
                          </div>
                        </div>

                        {/* Order Details if Ordered */}
                        {request.status === 'ordered' && (
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, padding: '12px 14px', background: '#eff6ff', borderRadius: 10, marginBottom: 14, border: '1px solid #bfdbfe' }}>
                            <div>
                              <p style={{ margin: '0 0 2px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#3b82f6', letterSpacing: '0.05em' }}>N° Commande</p>
                              <p style={{ margin: 0, fontWeight: 700, color: '#1e40af', fontSize: 13 }}>{request.order_number}</p>
                            </div>
                            <div>
                              <p style={{ margin: '0 0 2px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#3b82f6', letterSpacing: '0.05em' }}>Tiers</p>
                              <p style={{ margin: 0, fontWeight: 700, color: '#1e40af', fontSize: 13 }}>{request.tier}</p>
                            </div>
                            <div>
                              <p style={{ margin: '0 0 2px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#3b82f6', letterSpacing: '0.05em' }}>Montant TTC</p>
                              <p style={{ margin: 0, fontWeight: 700, color: '#1e40af', fontSize: 13 }}>{request.total_amount_ttc} €</p>
                            </div>
                            {request.is_school && (
                              <div style={{ gridColumn: '1 / -1', marginTop: 8 }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', background: '#fef3c7', color: '#92400e', borderRadius: 8, fontSize: 12, fontWeight: 700, border: '1px solid #fde68a' }}>
                                  <Building2 size={14} /> Commande École
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Articles Table */}
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                          <thead>
                            <tr style={{ background: '#f8fafc' }}>
                              <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Article</th>
                              <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Désignation</th>
                              <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Réf.</th>
                              <th style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Qté</th>
                              {isAdminForConsommables && (
                                <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Stock dispo</th>
                              )}
                            </tr>
                          </thead>
                          <tbody>
                            {request.articles && request.articles.map((a, idx) => (
                              <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '8px 12px', fontWeight: 600, color: '#1e293b' }}>{a.article || a.ref_commande || '—'}</td>
                                <td style={{ padding: '8px 12px', color: '#64748b' }}>{a.designation || '—'}</td>
                                <td style={{ padding: '8px 12px', color: '#64748b' }}>{a.ref_commande || '—'}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700, color: 'var(--primary-color)' }}>{a.quantite}</td>
                                {isAdminForConsommables && (
                                  <td style={{ padding: '8px 12px' }}><StockBadge line={a} /></td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>

                        {/* Commentaire utilisateur */}
                        {request.user_comment && (
                          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #f1f5f9' }}>
                            <div style={{ padding: '10px 14px', background: '#f8fafc', borderRadius: 8, borderLeft: '4px solid #cbd5e1' }}>
                              <p style={{ margin: '0 0 4px', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Annotation demandeur</p>
                              <p style={{ margin: 0, fontSize: 13, color: '#475569', fontStyle: 'italic' }}>"{request.user_comment}"</p>
                            </div>
                          </div>
                        )}

                        {/* Admin Actions */}
                        {isAdminForConsommables && (
                          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #f1f5f9', display: 'flex', gap: 8 }}>
                            {request.archived ? (
                              <>
                                <button onClick={() => handleUnarchiveRequest(request.id)}
                                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                                  <Archive size={14} /> Désarchiver
                                </button>
                                {request.ticket_id && (
                                  <a href={`/tickets/${request.ticket_id}`} target="_blank" rel="noreferrer"
                                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#f0fdfa', color: '#0f766e', border: '1px solid #99f6e4', borderRadius: 6, fontSize: 13, fontWeight: 700, textDecoration: 'none' }}>
                                    <Ticket size={14} /> Ticket #{request.ticket_id}
                                  </a>
                                )}
                              </>
                            ) : (
                              <>
                                {request.ticket_id ? (
                                  <a href={`/tickets/${request.ticket_id}`} target="_blank" rel="noreferrer"
                                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#f0fdfa', color: '#0f766e', border: '1px solid #99f6e4', borderRadius: 6, fontSize: 13, fontWeight: 700, textDecoration: 'none' }}>
                                    <Ticket size={14} /> Ticket #{request.ticket_id}
                                  </a>
                                ) : (
                                  <button onClick={() => openTicketDraft(request)}
                                    title="Prévisualiser le ticket, modifier son corps puis le créer"
                                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#0f766e', color: '#fff', border: 'none', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                                    <Ticket size={14} /> Créer un ticket
                                  </button>
                                )}
                                {canUseStock(request.status, request.archived) && hasStockAction(request.articles) && (
                                  <button onClick={() => setStockRequest({ id: request.id, lines: request.articles })}
                                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#f3e8ff', color: '#7e22ce', border: '1px solid #d8b4fe', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                                    <Package size={14} /> Prendre dans le stock
                                  </button>
                                )}
                                {request.status === 'pending' && (
                                  <button onClick={() => handleValidateRequest(request.id)}
                                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#dcfce7', color: '#15803d', border: '1px solid #86efac', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                                    <CheckCircle size={14} /> Valider la demande
                                  </button>
                                )}
                                {request.status === 'approved' && (
                                  <button onClick={() => setAdminTab('commander')}
                                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#eff6ff', color: '#1e40af', border: '1px solid #bfdbfe', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                                    <ShoppingCart size={14} /> Passer la commande
                                  </button>
                                )}
                                {request.status === 'ordered' && (
                                  <>
                                    <button onClick={() => pickAttachmentsFor(request.id)} disabled={uploadingFor === request.id}
                                      title="Ajouter un bordereau de livraison, une facture ou une photo à cette commande"
                                      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: uploadingFor === request.id ? 'default' : 'pointer', opacity: uploadingFor === request.id ? 0.6 : 1 }}>
                                      <Paperclip size={14} /> {uploadingFor === request.id ? 'Envoi…' : 'Ajouter une PJ'}
                                    </button>
                                    <button onClick={() => handleSendAr(request)}
                                      title={request.ar_sent_at ? `Renvoyer l'AR (code ${request.ar_code || '—'})` : "Envoyer l'accusé de réception de commande"}
                                      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#eef2ff', color: '#4338ca', border: '1px solid #c7d2fe', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                                      <Mail size={14} /> {request.ar_sent_at ? 'Renvoyer l\'AR' : 'Envoyer l\'AR'}
                                    </button>
                                  </>
                                )}
                                <button onClick={() => handleArchiveRequest(request.id)}
                                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                                  <Archive size={14} /> Archiver
                                </button>
                              </>
                            )}
                            <button onClick={() => openEditRequest(request)}
                              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#eff6ff', color: '#1e40af', border: '1px solid #bfdbfe', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                              <Edit2 size={14} /> Modifier
                            </button>
                            <button onClick={() => handleDeleteRequest(request.id)}
                              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: '#fff5f5', color: '#dc2626', border: '1px solid #fecaca', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                              <Trash2 size={14} /> Supprimer
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {editRequest && (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
            <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 14, width: '100%', maxWidth: 640, maxHeight: '90vh', overflowY: 'auto', padding: 24 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <h3 style={{ margin: 0, fontSize: 17, color: '#1e293b' }}>Modifier la demande n°{editRequest.id}</h3>
                <button onClick={() => setEditRequest(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}><X size={20} /></button>
              </div>
              {(() => {
                const inp: React.CSSProperties = { width: '100%', padding: '8px 10px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box' };
                const lbl: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 4 };
                const field = (key: string, label: string, type = 'text') => (
                  <div key={key}>
                    <label style={lbl}>{label}</label>
                    <input type={type} step={type === 'number' ? '0.01' : undefined} value={editForm[key] ?? ''} onChange={e => setEditForm({ ...editForm, [key]: e.target.value })} style={inp} />
                  </div>
                );
                return (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
                      {field('nom_referent', 'Référent')}
                      {field('email', 'Email', 'email')}
                      {field('tel_complet', 'Téléphone')}
                      {field('direction', 'Direction')}
                      {field('service', 'Service')}
                    </div>
                    {editRequest.status === 'ordered' && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 14, padding: 12, background: '#eff6ff', borderRadius: 10, border: '1px solid #bfdbfe' }}>
                        {field('order_number', 'N° Commande')}
                        {field('tier', 'Tiers')}
                        {field('total_amount_ttc', 'Montant TTC', 'number')}
                        <label style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#92400e', fontWeight: 600 }}>
                          <input type="checkbox" checked={!!editForm.is_school} onChange={e => setEditForm({ ...editForm, is_school: e.target.checked })} /> Commande École
                        </label>
                      </div>
                    )}
                    <div style={{ marginBottom: 14 }}>
                      <label style={lbl}>Annotation demandeur</label>
                      <textarea rows={2} value={editForm.user_comment ?? ''} onChange={e => setEditForm({ ...editForm, user_comment: e.target.value })} style={{ ...inp, resize: 'vertical' }} />
                    </div>
                    <label style={lbl}>Articles (quantité 0 = retirer)</label>
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 16 }}>
                      {(editRequest.articles || []).map(a => (
                        <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                          <span style={{ flex: 1, fontSize: 13, color: '#1e293b' }}>{a.article || a.ref_commande}{a.designation ? ` — ${a.designation}` : ''}</span>
                          <input type="number" min={0} value={editQty[a.id] ?? a.quantite} onChange={e => setEditQty({ ...editQty, [a.id]: Number(e.target.value) })} style={{ ...inp, width: 80, textAlign: 'center' }} />
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button onClick={() => setEditRequest(null)} disabled={editSaving} style={{ padding: '8px 16px', background: '#f1f5f9', border: '1px solid #e2e8f0', borderRadius: 8, fontWeight: 600, cursor: 'pointer' }}>Annuler</button>
                <button onClick={handleSaveEditRequest} disabled={editSaving} style={{ padding: '8px 16px', background: 'var(--primary-color)', color: 'white', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer' }}>{editSaving ? 'Enregistrement…' : 'Enregistrer'}</button>
              </div>
            </div>
          </div>
        )}

        {/* =================== CATALOG TAB =================== */}
        {activeTab === 'catalog' && isAdminForConsommables && (
          <>
            {/* Controls */}
            <div style={{ background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', padding: 20, marginBottom: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                <div style={{ position: 'relative', flex: 1, minWidth: 240 }}>
                  <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', pointerEvents: 'none' }} />
                  <input
                    type="text"
                    placeholder="Rechercher article ou code..."
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    style={{ width: '100%', paddingLeft: 40, paddingRight: 12, paddingTop: 10, paddingBottom: 10, border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }}
                  />
                </div>
                <select
                  value={selectedType || ''}
                  onChange={e => setSelectedType(e.target.value ? parseInt(e.target.value) : null)}
                  style={{ padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', color: '#374151', background: 'white' }}
                >
                  <option value="">Tous les types</option>
                  {consumableTypes.map(type => (
                    <option key={type.id} value={type.id}>{type.display_name}</option>
                  ))}
                </select>
                <button
                  onClick={handleAddCatalogArticle}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    background: 'var(--secondary-color)', color: 'white',
                    border: 'none', borderRadius: 8, padding: '10px 18px',
                    fontSize: 14, fontWeight: 600, cursor: 'pointer'
                  }}
                >
                  <Plus size={16} /> Ajouter
                </button>
              </div>
            </div>

            {/* Catalog Form Modal */}
            {showCatalogForm && (
              <div style={{
                position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                background: 'rgba(0, 0, 0, 0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                zIndex: 1000
              }}>
                <div style={{
                  background: 'white', borderRadius: 16, padding: 32, maxWidth: 500, width: '90%',
                  boxShadow: '0 20px 60px rgba(0,0,0,0.3)', maxHeight: '90vh', overflowY: 'auto'
                }} onClick={e => e.stopPropagation()}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
                    <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: 'var(--secondary-color)' }}>
                      {editingArticle ? 'Modifier un Article' : 'Ajouter un Article'}
                    </h2>
                    <button
                      onClick={() => { setShowCatalogForm(false); setEditingArticle(null); setCatalogFormData({ type_id: 0, designation: '', article: '', code_fabricant: '', ref_commande: '', stock: '' }); }}
                      style={{ background: 'none', border: 'none', fontSize: 24, cursor: 'pointer', color: '#64748b', padding: 0 }}
                    >
                      ×
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Type</label>
                      <select
                        value={catalogFormData.type_id}
                        onChange={e => setCatalogFormData({ ...catalogFormData, type_id: parseInt(e.target.value) })}
                        style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                      >
                        <option value={0}>Sélectionner un type</option>
                        {consumableTypes.map(t => <option key={t.id} value={t.id}>{t.display_name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Désignation (imprimante)</label>
                      <input type="text" placeholder="Ex: HP LaserJet Pro M404" value={catalogFormData.designation}
                        onChange={e => setCatalogFormData({ ...catalogFormData, designation: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Photo de l'imprimante</label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        {catalogFormData.designation.trim() && designationImages[catalogFormData.designation.trim()] && (
                          <img
                            src={resolveDesignationImageUrl(designationImages[catalogFormData.designation.trim()].image_path)}
                            alt={catalogFormData.designation}
                            style={{ width: 56, height: 56, objectFit: 'contain', borderRadius: 8, border: '1px solid #e2e8f0', background: '#f8fafc', flexShrink: 0 }}
                            onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                          />
                        )}
                        <label
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 8,
                            padding: '9px 16px', borderRadius: 8,
                            cursor: !catalogFormData.designation.trim() || catalogImageUploading ? 'default' : 'pointer',
                            fontSize: 13, fontWeight: 600, color: '#4338ca',
                            background: '#eef2ff', border: '1px solid #c7d2fe',
                            opacity: !catalogFormData.designation.trim() || catalogImageUploading ? 0.5 : 1,
                          }}
                        >
                          <Paperclip size={15} />
                          {catalogImageUploading ? 'Envoi…' : (designationImages[catalogFormData.designation.trim()] ? 'Remplacer la photo' : 'Ajouter une photo')}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={!catalogFormData.designation.trim() || catalogImageUploading}
                            onChange={handleCatalogImageUpload}
                            style={{ display: 'none' }}
                          />
                        </label>
                      </div>
                      {!catalogFormData.designation.trim() && (
                        <p style={{ margin: '6px 0 0', fontSize: 12, color: '#94a3b8' }}>Renseignez la désignation avant d'ajouter une photo.</p>
                      )}
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Article (consommable)</label>
                      <input type="text" placeholder="Ex: Toner noir" value={catalogFormData.article}
                        onChange={e => setCatalogFormData({ ...catalogFormData, article: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Code Fabricant</label>
                      <input type="text" placeholder="Ex: CF258A" value={catalogFormData.code_fabricant}
                        onChange={e => setCatalogFormData({ ...catalogFormData, code_fabricant: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Réf. Commande</label>
                      <input type="text" placeholder="Ex: CF258A-REF" value={catalogFormData.ref_commande}
                        onChange={e => setCatalogFormData({ ...catalogFormData, ref_commande: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Stock disponible</label>
                      <input type="number" min={0} step={1} value={catalogFormData.stock}
                        onChange={e => setCatalogFormData({ ...catalogFormData, stock: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
                    <button onClick={() => { setShowCatalogForm(false); setEditingArticle(null); setCatalogFormData({ type_id: 0, designation: '', article: '', code_fabricant: '', ref_commande: '', stock: '' }); }}
                      style={{ flex: 1, padding: '12px', border: '1.5px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
                      Annuler
                    </button>
                    <button onClick={handleSaveCatalogArticle}
                      style={{ flex: 1, padding: '12px', border: 'none', borderRadius: 8, background: 'var(--secondary-color)', color: 'white', cursor: 'pointer', fontWeight: 700, fontSize: 14 }}>
                      {editingArticle ? 'Mettre à jour' : 'Créer'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Catalog Table */}
            <div style={{ background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead>
                  <tr style={{ background: 'var(--secondary-color)' }}>
                    <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: 'white', fontSize: 13 }}>Image</th>
                    <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: 'white', fontSize: 13 }}>Type</th>
                    <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: 'white', fontSize: 13 }}>Désignation</th>
                    <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: 'white', fontSize: 13 }}>Article</th>
                    <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: 'white', fontSize: 13 }}>Code Fabricant</th>
                    <th style={{ padding: '14px 20px', textAlign: 'center', fontWeight: 700, color: 'white', fontSize: 13 }}>Stock</th>
                    <th style={{ padding: '14px 20px', textAlign: 'right', fontWeight: 700, color: 'white', fontSize: 13 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCatalogArticles.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: '50px 20px', textAlign: 'center', color: '#94a3b8' }}>
                        <Package size={40} style={{ display: 'block', margin: '0 auto 10px', opacity: 0.3 }} />
                        <p style={{ margin: 0, fontWeight: 600 }}>Aucun article trouvé</p>
                      </td>
                    </tr>
                  ) : (
                    filteredCatalogArticles.map((article, idx) => {
                      const articleImage = article.designation ? designationImages[article.designation] : undefined;
                      return (
                      <tr key={article.id} style={{ borderBottom: '1px solid #f1f5f9', background: idx % 2 === 0 ? 'white' : '#f8fafc' }}>
                        <td style={{ padding: '12px 20px' }}>
                          {articleImage ? (
                            <img
                              src={resolveDesignationImageUrl(articleImage.image_path)}
                              alt={article.designation || article.article}
                              style={{ width: 40, height: 40, objectFit: 'contain', borderRadius: 6, border: '1px solid #e2e8f0', background: '#f8fafc' }}
                              onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden'; }}
                            />
                          ) : (
                            <div style={{ width: 40, height: 40, borderRadius: 6, border: '1px dashed #e2e8f0', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <Image size={16} style={{ color: '#cbd5e1' }} />
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '12px 20px', fontWeight: 600, color: '#475569' }}>{article.type_display_name}</td>
                        <td style={{ padding: '12px 20px', color: '#64748b', fontSize: 13 }}>{article.designation || '—'}</td>
                        <td style={{ padding: '12px 20px', fontWeight: 700, color: '#1e293b' }}>{article.article}</td>
                        <td style={{ padding: '12px 20px', color: '#64748b' }}>{article.code_fabricant || '—'}</td>
                        <td style={{ padding: '12px 20px', textAlign: 'center', fontWeight: 700, color: article.stock ? '#15803d' : '#94a3b8' }}>{article.stock ?? 0}</td>
                        <td style={{ padding: '12px 20px', textAlign: 'right' }}>
                          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                            <button onClick={() => handleEditCatalogArticle(article)}
                              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', background: '#eff6ff', color: 'var(--secondary-color)', border: '1px solid #bfdbfe', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                              <Edit2 size={14} /> Modifier
                            </button>
                            <button onClick={() => handleDeleteCatalogArticle(article.id, article.article)}
                              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', background: '#fff5f5', color: '#dc2626', border: '1px solid #fecaca', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                              <Trash2 size={14} /> Supprimer
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', fontSize: 13, color: '#64748b', fontWeight: 500 }}>
                {filteredCatalogArticles.length} article(s) affiché(s) sur {catalogArticles.length}
              </div>
            </div>
          </>
        )}

        {/* =================== IMAGES TAB =================== */}
        {activeTab === 'images' && isAdminForConsommables && (
          <DesignationImagesManager token={token!} designations={allCatalogDesignations} />
        )}

        {/* =================== RECAP TAB =================== */}
        {activeTab === 'recap' && isAdminForConsommables && (
          <ConsommablesRecap token={token!} />
        )}

        {activeTab === 'managers' && isAdminForConsommables && (
          <ConsommablesManagers token={token!} />
        )}

        {stockRequest && (
          <StockModal
            token={token!}
            requestId={stockRequest.id}
            lines={stockRequest.lines}
            onClose={() => setStockRequest(null)}
            onSaved={() => { setStockRequest(null); loadRequests(); }}
          />
        )}
      </div>

      {ticketDraftLoading && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: '22px 28px', fontSize: 14, fontWeight: 600, color: '#334155', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
            Préparation de l'aperçu du ticket…
          </div>
        </div>
      )}

      {ticketDraft && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
          onClick={closeTicketDraft}
        >
          <div
            style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 900, maxHeight: '92vh', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 70px rgba(0,0,0,0.35)', overflow: 'hidden' }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ padding: '18px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Ticket size={20} color="#0f766e" /> Aperçu du ticket
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#64748b' }}>
                  Vérifiez le récapitulatif et modifiez le corps si nécessaire. La demande n°{ticketDraft.request_id} sera clôturée et archivée après création.
                </p>
              </div>
              <button onClick={closeTicketDraft} disabled={ticketCreating}
                style={{ background: 'none', border: 'none', fontSize: 26, lineHeight: 1, cursor: ticketCreating ? 'default' : 'pointer', color: '#64748b', padding: 0 }}>
                ×
              </button>
            </div>

            <div style={{ padding: '14px 24px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10, borderBottom: '1px solid #f1f5f9', background: '#f8fafc' }}>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#94a3b8' }}>Demandeur</div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: '#1e293b' }}>{ticketDraft.request.nom_referent || '—'}</div>
                {ticketDraft.request.email && <div style={{ fontSize: 11.5, color: '#64748b' }}>{ticketDraft.request.email}</div>}
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#94a3b8' }}>Direction / service</div>
                <div style={{ fontSize: 13, color: '#334155' }}>{formatOrgName(ticketDraft.request.direction || '—')}</div>
                <div style={{ fontSize: 12, color: '#64748b' }}>{formatOrgName(ticketDraft.request.service || '—')}</div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#94a3b8' }}>Type / articles</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#1e293b' }}>{ticketDraft.request.type_name || '—'}</div>
                <div style={{ fontSize: 12, color: '#64748b' }}>{ticketDraft.articles.length} article(s) — {ticketDraft.articles.reduce((s, a) => s + (a.quantite || 0), 0)} unité(s)</div>
              </div>
            </div>

            <div style={{ padding: '16px 24px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#475569', marginBottom: 6 }}>
                  Titre du ticket
                </label>
                <input
                  type="text"
                  value={ticketDraft.title}
                  onChange={e => setTicketDraft({ ...ticketDraft, title: e.target.value })}
                  maxLength={250}
                  style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #cbd5e1', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box', outline: 'none' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#475569', marginBottom: 6 }}>
                  Corps du ticket (modifiable)
                </label>
                <textarea
                  value={ticketDraft.content}
                  onChange={e => setTicketDraft({ ...ticketDraft, content: e.target.value })}
                  rows={16}
                  style={{ width: '100%', padding: '12px', border: '1.5px solid #cbd5e1', borderRadius: 8, fontSize: 13, lineHeight: 1.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', boxSizing: 'border-box', resize: 'vertical', outline: 'none' }}
                />
                <p style={{ margin: '4px 0 0', fontSize: 11.5, color: '#94a3b8' }}>
                  Les retours à la ligne sont conservés dans le ticket.
                </p>
              </div>
              {ticketError && (
                <div style={{ padding: '10px 12px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: 13 }}>
                  {ticketError}
                </div>
              )}
            </div>

            <div style={{ padding: '14px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: 10, background: '#f8fafc' }}>
              <button onClick={closeTicketDraft} disabled={ticketCreating}
                style={{ padding: '10px 18px', borderRadius: 8, border: '1.5px solid #e2e8f0', background: '#fff', color: '#475569', fontWeight: 600, fontSize: 13.5, cursor: ticketCreating ? 'default' : 'pointer' }}>
                Annuler
              </button>
              <button onClick={confirmCreateTicket} disabled={ticketCreating || !ticketDraft.title.trim() || !ticketDraft.content.trim()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 20px', borderRadius: 8, border: 'none', background: '#0f766e', color: '#fff', fontWeight: 800, fontSize: 13.5, cursor: ticketCreating || !ticketDraft.title.trim() || !ticketDraft.content.trim() ? 'default' : 'pointer', opacity: ticketCreating || !ticketDraft.title.trim() || !ticketDraft.content.trim() ? 0.6 : 1 }}>
                <Ticket size={15} /> {ticketCreating ? 'Création…' : 'Créer le ticket'}
              </button>
            </div>
          </div>
        </div>
      )}

      <input
        ref={uploadInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.eml,.msg,application/pdf,image/*"
        onChange={handleAttachmentUpload}
      />
      {viewerDocId !== null && (
        <DocumentViewer documentId={viewerDocId} onClose={() => setViewerDocId(null)} canEdit={false} />
      )}
    </div>
  );
};

interface ToOrderItem {
  request_id: number;
  direction: string;
  service: string;
  nom_referent: string;
  email: string;
  date_commande: string;
  created_at: string;
  type_consommable: string;
  user_comment?: string;
  articles: { line_id: number; catalog_id: number; article: string; designation: string; code_fabricant: string; ref_commande: string; quantite: number; quantite_stock: number; stock: number }[];
}

const ConsommablesACommander: React.FC<{ token: string; onChanged?: () => void }> = ({ token, onChanged }) => {
  const [items, setItems] = useState<ToOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [orderingItem, setOrderingItem] = useState<ToOrderItem | null>(null);
  const [orderData, setOrderData] = useState({
    order_number: '',
    tier: 'UGAP',
    total_amount_ttc: '',
    is_school: false
  });
  const [modifiedArticles, setModifiedArticles] = useState<{ catalog_id: number; quantite: number }[]>([]);
  const [stockItem, setStockItem] = useState<ToOrderItem | null>(null);

  useEffect(() => {
    loadItems();
  }, []);

  const loadItems = async () => {
    try {
      setLoading(true);
      const response = await axios.get('/api/consumable/requests/to-order', {
        headers: { Authorization: `Bearer ${token}` },
      });
      setItems(response.data);
    } catch (error) {
      console.error('Error loading items to order:', error);
    } finally {
      setLoading(false);
    }
  };

  const startOrdering = (item: ToOrderItem) => {
    setOrderingItem(item);
    setOrderData({ order_number: '', tier: 'UGAP', total_amount_ttc: '', is_school: false });
    // Quantités à commander : ce que le stock n'a pas déjà couvert.
    setModifiedArticles((item.articles || []).map(a => ({ catalog_id: a.catalog_id, quantite: a.quantite - (a.quantite_stock || 0) })));
  };

  const handleUpdateQty = (catalog_id: number, newQty: number) => {
    setModifiedArticles(prev => prev.map(a => 
      a.catalog_id === catalog_id ? { ...a, quantite: Math.max(0, newQty) } : a
    ));
  };

  const handleOrderSubmit = async () => {
    if (!orderingItem) return;
    if (!orderData.order_number) {
      alert('Veuillez saisir un numéro de commande');
      return;
    }

    try {
      await axios.put(`/api/consumable/admin/${orderingItem.request_id}/status`, {
        status: 'ordered',
        order_number: orderData.order_number,
        tier: orderData.tier,
        total_amount_ttc: parseFloat(orderData.total_amount_ttc) || 0,
        is_school: orderData.is_school,
        articles: modifiedArticles
      }, {
        headers: { Authorization: `Bearer ${token}` },
      });

      alert('Commande validée avec succès');
      setOrderingItem(null);
      loadItems();
      onChanged?.();
    } catch (error: any) {
      alert(error.response?.data?.error || 'Erreur lors de la validation de la commande');
    }
  };

  if (loading) {
    return <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8' }}>Chargement...</div>;
  }

  if (items.length === 0) {
    return (
      <div style={{
        textAlign: 'center', padding: '60px 20px',
        background: 'white', borderRadius: 16, border: '2px dashed #e2e8f0',
        marginTop: 20
      }}>
        <ShoppingBag size={48} style={{ display: 'block', margin: '0 auto 12px', color: '#cbd5e1' }} />
        <p style={{ margin: '0 0 6px', fontWeight: 600, color: '#64748b' }}>Aucun consommable à commander</p>
        <p style={{ margin: 0, fontSize: 13, color: '#94a3b8' }}>Validez des demandes pour voir apparaître les articles ici</p>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <ShoppingBag size={22} style={{ color: '#16a34a' }} />
        <h3 style={{ fontSize: 18, fontWeight: 700, color: '#16a34a', margin: 0 }}>
          Consommables à commander ({items.length} demande{items.length > 1 ? 's' : ''})
        </h3>
      </div>

      {orderingItem && (
        <div style={{ 
          background: 'white', borderRadius: 16, border: '2px solid var(--secondary-color)', 
          padding: 24, marginBottom: 24, boxShadow: '0 8px 30px rgba(0,51,102,0.15)' 
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <h4 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--secondary-color)' }}>
              Validation de la Commande n°{orderingItem.request_id}
            </h4>
            <button onClick={() => setOrderingItem(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
              <X size={20} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16, marginBottom: 24 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 6 }}>
                Numéro de Commande <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <input 
                type="text" 
                value={orderData.order_number}
                onChange={e => setOrderData({ ...orderData, order_number: e.target.value })}
                placeholder="ex: CMD-2024-001"
                style={{ width: '100%', padding: '10px', border: '1.5px solid #e2e8f0', borderRadius: 8, outline: 'none', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 6 }}>Tiers</label>
              <input 
                type="text" 
                value={orderData.tier}
                onChange={e => setOrderData({ ...orderData, tier: e.target.value })}
                placeholder="ex: UGAP"
                style={{ width: '100%', padding: '10px', border: '1.5px solid #e2e8f0', borderRadius: 8, outline: 'none', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 6 }}>Montant TTC (€)</label>
              <input 
                type="number" 
                step="0.01"
                value={orderData.total_amount_ttc}
                onChange={e => setOrderData({ ...orderData, total_amount_ttc: e.target.value })}
                placeholder="ex: 150.50"
                style={{ width: '100%', padding: '10px', border: '1.5px solid #e2e8f0', borderRadius: 8, outline: 'none', boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', background: '#f8fafc', padding: '10px 16px', borderRadius: 10, border: '1.5px solid #e2e8f0' }}>
                <input 
                  type="checkbox" 
                  checked={orderData.is_school}
                  onChange={e => setOrderData({ ...orderData, is_school: e.target.checked })}
                  style={{ width: 18, height: 18, cursor: 'pointer' }}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Building2 size={16} style={{ color: '#3b82f6' }} />
                  <span style={{ fontSize: 14, fontWeight: 600, color: '#1e293b' }}>Commande pour une école ?</span>
                </div>
              </label>
            </div>
          </div>

          <p style={{ margin: '0 0 12px', fontSize: 13, fontWeight: 700, color: '#1e293b' }}>Articles et quantités à commander :</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
            {orderingItem.articles.map(article => {
              const modified = modifiedArticles.find(a => a.catalog_id === article.catalog_id);
              return (
                <div key={article.catalog_id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0' }}>
                  <div style={{ flex: 1 }}>
                    <p style={{ margin: 0, fontWeight: 700, fontSize: 13, color: '#1e293b' }}>{article.article}</p>
                    <p style={{ margin: '2px 0 0', fontSize: 11, color: '#64748b' }}>{article.designation} — Réf: {article.code_fabricant || article.ref_commande}</p>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 12, color: '#64748b' }}>Demandé: {article.quantite}</span>
                    <StockBadge line={article} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button onClick={() => handleUpdateQty(article.catalog_id, (modified?.quantite || 0) - 1)} 
                        style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer', fontWeight: 700 }}>-</button>
                      <input 
                        type="number" 
                        value={modified?.quantite || 0}
                        onChange={e => handleUpdateQty(article.catalog_id, parseInt(e.target.value) || 0)}
                        style={{ width: 50, padding: '5px', textAlign: 'center', border: '1.5px solid var(--secondary-color)', borderRadius: 6, fontWeight: 700 }}
                      />
                      <button onClick={() => handleUpdateQty(article.catalog_id, (modified?.quantite || 0) + 1)}
                        style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer', fontWeight: 700 }}>+</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
            <button onClick={() => setOrderingItem(null)}
              style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600 }}>
              Annuler
            </button>
            <button onClick={handleOrderSubmit}
              style={{ padding: '10px 24px', border: 'none', borderRadius: 8, background: '#16a34a', color: 'white', cursor: 'pointer', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle size={18} /> Confirmer la commande
            </button>
          </div>
        </div>
      )}

      {items.map((item) => (
        <div key={item.request_id} style={{
          background: 'white', borderRadius: 14, border: '1px solid #e2e8f0',
          padding: 20, marginBottom: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
          display: orderingItem?.request_id === item.request_id ? 'none' : 'block'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 15, color: '#1e293b' }}>
                Demande n°{item.request_id} — {item.type_consommable}
              </p>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: '#64748b', display: 'flex', alignItems: 'center', gap: 6 }}>
                {formatOrgName(item.direction)} / {formatOrgName(item.service)} — {item.nom_referent}
                <AgentPresenceBadge email={item.email} name={item.nom_referent} size={11} />
              </p>
              {item.email && <p style={{ margin: '2px 0 0', fontSize: 11, color: '#94a3b8' }}>{item.email}</p>}
            </div>
            <div style={{ textAlign: 'right' }}>
              <span style={{ fontSize: 12, color: '#94a3b8' }}>
                {new Date(item.created_at).toLocaleDateString('fr-FR')}
              </span>
              <div style={{ marginTop: 8 }}>
                {hasStockAction(item.articles?.map(a => ({ ...a, id: a.line_id }))) && (
                  <button
                    onClick={() => setStockItem(item)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px', marginRight: 8, background: '#f3e8ff', color: '#7e22ce', border: '1px solid #d8b4fe', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                    <Package size={14} /> Prendre dans le stock
                  </button>
                )}
                <button
                  onClick={() => startOrdering(item)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', background: 'var(--secondary-color)', color: 'white', border: 'none', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                  <ShoppingCart size={14} /> Passer la commande
                </button>
              </div>
            </div>
          </div>

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f8fafc' }}>
                <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Article</th>
                <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Désignation</th>
                <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Réf.</th>
                <th style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Qté</th>
                <th style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 700, color: '#475569', borderBottom: '2px solid #e2e8f0' }}>Stock dispo</th>
              </tr>
            </thead>
            <tbody>
              {item.articles && item.articles.map((a, idx) => (
                <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '8px 12px', fontWeight: 600, color: '#1e293b' }}>{a.article}</td>
                  <td style={{ padding: '8px 12px', color: '#64748b' }}>{a.designation || '—'}</td>
                  <td style={{ padding: '8px 12px', color: '#64748b' }}>{a.code_fabricant || a.ref_commande || '—'}</td>
                  <td style={{ padding: '8px 12px', textAlign: 'center', fontWeight: 700, color: 'var(--primary-color)' }}>{a.quantite}</td>
                  <td style={{ padding: '8px 12px' }}><StockBadge line={a} /></td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Commentaire utilisateur */}
          {item.user_comment && (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #f1f5f9' }}>
              <div style={{ padding: '10px 14px', background: '#f8fafc', borderRadius: 8, borderLeft: '4px solid #cbd5e1' }}>
                <p style={{ margin: '0 0 4px', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Annotation demandeur</p>
                <p style={{ margin: 0, fontSize: 13, color: '#475569', fontStyle: 'italic' }}>"{item.user_comment}"</p>
              </div>
            </div>
          )}
        </div>
      ))}

      {stockItem && (
        <StockModal
          token={token}
          requestId={stockItem.request_id}
          lines={stockItem.articles.map(a => ({ ...a, id: a.line_id }))}
          onClose={() => setStockItem(null)}
          onSaved={() => { setStockItem(null); loadItems(); onChanged?.(); }}
        />
      )}
    </div>
  );
};

interface ArticleRowProps {
  article: ConsumableArticle;
  inCartQty: number;
  onAdd: (quantity: number) => void;
  showDesignation?: boolean;
}

const ArticleRow: React.FC<ArticleRowProps> = ({ article, inCartQty, onAdd, showDesignation }) => {
  const [qty, setQty] = useState(1);

  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '12px 16px', border: '1.5px solid #e2e8f0', borderRadius: 10,
      background: inCartQty > 0 ? '#f0fdf4' : 'white',
      borderColor: inCartQty > 0 ? '#86efac' : '#e2e8f0',
      transition: 'all 0.2s', gap: 12
    }}>
      <div style={{ flex: 1 }}>
        {showDesignation && article.designation ? (
          <>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 14, color: '#1e293b' }}>
              {article.designation}{article.code_fabricant ? <span style={{ color: '#64748b', fontWeight: 500 }}> ({article.code_fabricant})</span> : ''}
            </p>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: '#64748b' }}>{article.article}</p>
          </>
        ) : (
          <>
            <p style={{ margin: 0, fontWeight: 600, fontSize: 14, color: '#1e293b' }}>{article.article}</p>
            {article.code_fabricant && (
              <p style={{ margin: '2px 0 0', fontSize: 12, color: '#94a3b8' }}>Réf: {article.code_fabricant}</p>
            )}
          </>
        )}
      </div>
      {inCartQty > 0 && (
        <span style={{
          background: '#dcfce7', color: '#166534', padding: '2px 8px',
          borderRadius: 12, fontSize: 11, fontWeight: 700
        }}>
          {inCartQty} au panier
        </span>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <input
          type="number"
          min="1"
          value={qty}
          onChange={e => setQty(Math.max(1, parseInt(e.target.value) || 1))}
          style={{ width: 60, padding: '8px', border: '1.5px solid #e2e8f0', borderRadius: 8, textAlign: 'center', fontSize: 14, fontWeight: 600, fontFamily: 'inherit' }}
        />
        <button
          onClick={() => { onAdd(qty); setQty(1); }}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '8px 16px', border: 'none', borderRadius: 8,
            background: 'var(--secondary-color)', color: 'white',
            cursor: 'pointer', fontWeight: 700, fontSize: 13,
            transition: 'all 0.2s'
          }}
          onMouseEnter={e => (e.currentTarget.style.background = '#002244')}
          onMouseLeave={e => (e.currentTarget.style.background = 'var(--secondary-color)')}
        >
          <ShoppingCart size={16} /> Ajouter
        </button>
      </div>
    </div>
  );
};

const ConsommablesRecap: React.FC<{ token: string }> = ({ token }) => {
  const currentYear = String(new Date().getFullYear());
  const currentMonth = new Date().toISOString().slice(0, 7);

  const [requests, setRequests] = useState<ConsumableRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [expandedRequests, setExpandedRequests] = useState<number[]>([]);
  const [expandedDirections, setExpandedDirections] = useState<string[]>([]);
  const [expandedSchools, setExpandedSchools] = useState<string[]>([]);
  const [recapMode, setRecapMode] = useState<'details' | 'global' | 'ecoles'>('details');
  const [amountMode, setAmountMode] = useState<'month' | 'annual'>('month');
  const now = new Date();
  const currentSchoolYear = now.getMonth() + 1 >= 8
    ? `${now.getFullYear()}/${now.getFullYear() + 1}`
    : `${now.getFullYear() - 1}/${now.getFullYear()}`;
  const [selectedSchoolYear, setSelectedSchoolYear] = useState(currentSchoolYear);

  useEffect(() => {
    loadRequests();
  }, []);

  const loadRequests = async () => {
    try {
      setLoading(true);
      const response = await axios.get('/api/consumable/admin/all', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const ordered = response.data.filter((r: any) => r.status === 'ordered');
      setRequests(ordered);

      if (ordered.length > 0) {
        // Init selectedMonth to most recent available month
        const months = (Array.from(new Set(ordered.map((r: any) => getMonthStr(r.date_commande)))) as string[])
          .filter(Boolean).sort((a, b) => b.localeCompare(a));
        if (months.length > 0 && !months.includes(currentMonth)) {
          setSelectedMonth(months[0]);
        }
        // Init selectedYear to most recent available year
        const years = (Array.from(new Set(months.map(m => m.split('-')[0]))) as string[])
          .sort((a, b) => b.localeCompare(a));
        if (years.length > 0 && !years.includes(currentYear)) {
          setSelectedYear(years[0]);
        }
      }
    } catch (error) {
      console.error('Error loading requests for recap:', error);
    } finally {
      setLoading(false);
    }
  };

  const getMonthStr = (dateVal: any) => {
    if (!dateVal) return "";
    const str = typeof dateVal === 'string' ? dateVal : new Date(dateVal).toISOString();
    const parts = str.split('T')[0].split('-');
    return parts.length >= 2 ? `${parts[0]}-${parts[1]}` : "";
  };

  const getYearStr = (dateVal: any) => getMonthStr(dateVal).split('-')[0];

  // Mode month → filter by selectedMonth ; mode annual → filter by selectedYear
  const filteredRequests = requests.filter(r => {
    if (amountMode === 'month') return getMonthStr(r.date_commande) === selectedMonth;
    return getYearStr(r.date_commande) === selectedYear;
  });

  // Stats cards
  const monthlyTotal = requests
    .filter(r => getMonthStr(r.date_commande) === selectedMonth)
    .reduce((sum, r) => sum + (Number(r.total_amount_ttc) || 0), 0);

  const annualTotal = requests
    .filter(r => getYearStr(r.date_commande) === selectedYear)
    .reduce((sum, r) => sum + (Number(r.total_amount_ttc) || 0), 0);

  // Available selectors
  const availableMonths = (Array.from(new Set(requests.map(r => getMonthStr(r.date_commande)))) as string[])
    .filter(Boolean).sort((a, b) => b.localeCompare(a));

  const availableYears = (Array.from(new Set(availableMonths.map(m => m.split('-')[0]))) as string[])
    .sort((a, b) => b.localeCompare(a));

  // Année scolaire (août → juillet) : 2026/2027, etc.
  const getSchoolYear = (dateVal: any) => {
    if (!dateVal) return '';
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return '';
    // Date métier en heure de Paris (les DATE PostgreSQL ressortent en UTC).
    const parts = d.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' }).split('-');
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    return m >= 8 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
  };
  const availableSchoolYears = (Array.from(new Set(requests.map(r => getSchoolYear(r.date_commande)))) as string[])
    .filter(Boolean).sort((a, b) => b.localeCompare(a));
  const schoolYearOptions = Array.from(new Set([currentSchoolYear, ...availableSchoolYears])).sort((a, b) => b.localeCompare(a));
  const previousSchoolYear = (() => {
    const [a, b] = selectedSchoolYear.split('/').map(Number);
    return Number.isFinite(a) && Number.isFinite(b) ? `${a - 1}/${b - 1}` : '';
  })();
  const schoolRequests = requests.filter(r => r.is_school);
  const schoolRecap = (() => {
    const map = new Map<string, {
      school: string; direction: string; current: number; previous: number;
      currentCount: number; previousCount: number;
      currentRequests: ConsumableRequest[]; previousRequests: ConsumableRequest[];
    }>();
    for (const r of schoolRequests) {
      const key = (r.service || r.nom_referent || 'École inconnue').trim();
      const schoolYear = getSchoolYear(r.date_commande);
      if (schoolYear !== selectedSchoolYear && schoolYear !== previousSchoolYear) continue;
      const row = map.get(key) || {
        school: key, direction: r.direction || '', current: 0, previous: 0,
        currentCount: 0, previousCount: 0, currentRequests: [], previousRequests: [],
      };
      const amt = Number(r.total_amount_ttc) || 0;
      if (schoolYear === selectedSchoolYear) {
        row.current += amt; row.currentCount++; row.currentRequests.push(r);
      } else {
        row.previous += amt; row.previousCount++; row.previousRequests.push(r);
      }
      if (!row.direction && r.direction) row.direction = r.direction;
      map.set(key, row);
    }
    for (const row of map.values()) {
      row.currentRequests.sort((a, b) => String(a.date_commande).localeCompare(String(b.date_commande)));
      row.previousRequests.sort((a, b) => String(a.date_commande).localeCompare(String(b.date_commande)));
    }
    return [...map.values()].sort((a, b) => b.current - a.current || a.school.localeCompare(b.school));
  })();
  const schoolCurrentTotal = schoolRecap.reduce((s, r) => s + r.current, 0);
  const schoolPreviousTotal = schoolRecap.reduce((s, r) => s + r.previous, 0);

  const toggleRequest = (id: number) => {
    setExpandedRequests(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const toggleDirection = (dir: string) => {
    setExpandedDirections(prev => prev.includes(dir) ? prev.filter(x => x !== dir) : [...prev, dir]);
  };

  const toggleSchool = (school: string) => {
    setExpandedSchools(prev => prev.includes(school) ? prev.filter(x => x !== school) : [...prev, school]);
  };

  // Grouping logic for global view
  const globalData = filteredRequests.reduce((acc: any, r) => {
    const dir = r.direction || "Inconnu";
    const svc = r.service || "Sans service";
    const amt = Number(r.total_amount_ttc) || 0;

    if (!acc[dir]) acc[dir] = { total: 0, services: {} };
    acc[dir].total += amt;
    if (!acc[dir].services[svc]) acc[dir].services[svc] = 0;
    acc[dir].services[svc] += amt;
    return acc;
  }, {});

  if (loading) return <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8' }}>Chargement du récapitulatif...</div>;

  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: 24, marginBottom: 24, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
        
        {/* HEADER CONTROLS */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, gap: 20, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: '#f0f5ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <ListChecks size={22} style={{ color: 'var(--secondary-color)' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 18, fontWeight: 800, color: 'var(--secondary-color)', margin: 0 }}>Récapitulatif des Commandes</h3>
              <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
                <button onClick={() => setRecapMode('details')} style={{ background: 'none', border: 'none', padding: 0, fontSize: 12, fontWeight: 700, color: recapMode === 'details' ? 'var(--primary-color)' : '#94a3b8', cursor: 'pointer', textDecoration: recapMode === 'details' ? 'underline' : 'none' }}>Vue Détails</button>
                <button onClick={() => setRecapMode('global')} style={{ background: 'none', border: 'none', padding: 0, fontSize: 12, fontWeight: 700, color: recapMode === 'global' ? 'var(--primary-color)' : '#94a3b8', cursor: 'pointer', textDecoration: recapMode === 'global' ? 'underline' : 'none' }}>Vue Globale</button>
                <button onClick={() => setRecapMode('ecoles')} style={{ background: 'none', border: 'none', padding: 0, fontSize: 12, fontWeight: 700, color: recapMode === 'ecoles' ? 'var(--primary-color)' : '#94a3b8', cursor: 'pointer', textDecoration: recapMode === 'ecoles' ? 'underline' : 'none' }}>Vue Écoles</button>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            {recapMode === 'ecoles' ? (
              <select
                value={selectedSchoolYear}
                onChange={e => setSelectedSchoolYear(e.target.value)}
                style={{ padding: '8px 12px', borderRadius: 8, border: '1.5px solid #3b82f6', outline: 'none', fontWeight: 700, color: '#1e3a8a', background: '#eff6ff' }}
              >
                {schoolYearOptions.map(y => (
                  <option key={y} value={y}>Année scolaire {y}</option>
                ))}
              </select>
            ) : (
              <>
                <div style={{ display: 'flex', background: '#f1f5f9', padding: 4, borderRadius: 8 }}>
                  <button onClick={() => setAmountMode('month')} style={{ padding: '6px 12px', borderRadius: 6, border: 'none', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: amountMode === 'month' ? 'white' : 'transparent', color: amountMode === 'month' ? '#1e293b' : '#64748b', boxShadow: amountMode === 'month' ? '0 2px 4px rgba(0,0,0,0.05)' : 'none' }}>Mois</button>
                  <button onClick={() => setAmountMode('annual')} style={{ padding: '6px 12px', borderRadius: 6, border: 'none', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: amountMode === 'annual' ? 'white' : 'transparent', color: amountMode === 'annual' ? '#1e293b' : '#64748b', boxShadow: amountMode === 'annual' ? '0 2px 4px rgba(0,0,0,0.05)' : 'none' }}>Cumulé An</button>
                </div>

                {amountMode === 'month' ? (
                  <select
                    value={selectedMonth}
                    onChange={e => setSelectedMonth(e.target.value)}
                    style={{ padding: '8px 12px', borderRadius: 8, border: '1.5px solid #e2e8f0', outline: 'none', fontWeight: 600, color: '#1e293b' }}
                  >
                    {availableMonths.map(m => (
                      <option key={m} value={m}>
                        {new Date(m + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    value={selectedYear}
                    onChange={e => setSelectedYear(e.target.value)}
                    style={{ padding: '8px 12px', borderRadius: 8, border: '1.5px solid #3b82f6', outline: 'none', fontWeight: 700, color: '#1e3a8a', background: '#eff6ff' }}
                  >
                    {availableYears.map(y => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                )}
              </>
            )}
          </div>
        </div>

        {/* TOP STATS */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 32 }}>
          {recapMode === 'ecoles' ? (
            <>
              <div style={{ background: '#eff6ff', border: '2px solid #3b82f6', borderRadius: 12, padding: 20 }}>
                <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 700, color: '#1e40af', textTransform: 'uppercase' }}>
                  Total écoles — Année scolaire {selectedSchoolYear}
                </p>
                <p style={{ margin: 0, fontSize: 28, fontWeight: 900, color: '#1d4ed8' }}>
                  {schoolCurrentTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                </p>
                <p style={{ margin: '6px 0 0', fontSize: 12, color: '#60a5fa' }}>
                  {schoolRecap.filter(r => r.current > 0).length} école(s) — {schoolRecap.reduce((s, r) => s + r.currentCount, 0)} commande(s)
                </p>
              </div>
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 20 }}>
                <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  Comparaison — Année scolaire {previousSchoolYear || 'N-1'}
                </p>
                <p style={{ margin: 0, fontSize: 28, fontWeight: 900, color: '#475569' }}>
                  {schoolPreviousTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                </p>
                <p style={{ margin: '6px 0 0', fontSize: 12, color: schoolCurrentTotal >= schoolPreviousTotal ? '#dc2626' : '#16a34a', fontWeight: 700 }}>
                  {schoolPreviousTotal > 0
                    ? `${schoolCurrentTotal >= schoolPreviousTotal ? '+' : ''}${(((schoolCurrentTotal - schoolPreviousTotal) / schoolPreviousTotal) * 100).toFixed(1)} %`
                    : 'Pas d\'historique N-1'}
                </p>
              </div>
            </>
          ) : amountMode === 'month' ? (
            <>
              <div style={{ background: '#f0fdf4', border: '2px solid #bbf7d0', borderRadius: 12, padding: 20 }}>
                <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 700, color: '#166534', textTransform: 'uppercase' }}>
                  Total du mois — {new Date(selectedMonth + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}
                </p>
                <p style={{ margin: 0, fontSize: 28, fontWeight: 900, color: '#15803d' }}>{monthlyTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €</p>
                <p style={{ margin: '6px 0 0', fontSize: 12, color: '#4ade80' }}>{filteredRequests.length} commande{filteredRequests.length > 1 ? 's' : ''}</p>
              </div>
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 20 }}>
                <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  Cumul année {selectedMonth.split('-')[0]}
                </p>
                <p style={{ margin: 0, fontSize: 28, fontWeight: 900, color: '#475569' }}>
                  {requests.filter(r => getYearStr(r.date_commande) === selectedMonth.split('-')[0]).reduce((s, r) => s + (Number(r.total_amount_ttc) || 0), 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                </p>
                <p style={{ margin: '6px 0 0', fontSize: 12, color: '#94a3b8' }}>
                  {requests.filter(r => getYearStr(r.date_commande) === selectedMonth.split('-')[0]).length} commande{requests.filter(r => getYearStr(r.date_commande) === selectedMonth.split('-')[0]).length > 1 ? 's' : ''}
                </p>
              </div>
            </>
          ) : (
            <>
              <div style={{ background: '#eff6ff', border: '2px solid #3b82f6', borderRadius: 12, padding: 20 }}>
                <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 700, color: '#1e40af', textTransform: 'uppercase' }}>
                  Total cumulé — Année {selectedYear}
                </p>
                <p style={{ margin: 0, fontSize: 28, fontWeight: 900, color: '#1d4ed8' }}>{annualTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €</p>
                <p style={{ margin: '6px 0 0', fontSize: 12, color: '#60a5fa' }}>{filteredRequests.length} commande{filteredRequests.length > 1 ? 's' : ''}</p>
              </div>
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 20 }}>
                <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  Répartition mensuelle {selectedYear}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {availableMonths.filter(m => m.startsWith(selectedYear)).sort().map(m => {
                    const mTotal = requests.filter(r => getMonthStr(r.date_commande) === m).reduce((s, r) => s + (Number(r.total_amount_ttc) || 0), 0);
                    return (
                      <div key={m} style={{ fontSize: 11, padding: '3px 8px', background: '#e2e8f0', borderRadius: 8, color: '#475569' }}>
                        <span style={{ fontWeight: 700 }}>{new Date(m + '-01').toLocaleDateString('fr-FR', { month: 'short' })}</span>
                        {' '}{mTotal.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} €
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {/* MAIN DATA TABLE / LIST */}
        <div style={{ border: '1px solid #f1f5f9', borderRadius: 12, overflow: 'hidden' }}>
          {recapMode === 'ecoles' ? (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                  <th style={{ padding: '14px 16px', textAlign: 'left', color: '#475569', fontWeight: 700 }}>École</th>
                  <th style={{ padding: '14px 16px', textAlign: 'left', color: '#475569', fontWeight: 700 }}>Direction</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right', color: '#475569', fontWeight: 700 }}>{selectedSchoolYear}</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right', color: '#475569', fontWeight: 700 }}>{previousSchoolYear || 'N-1'}</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right', color: '#475569', fontWeight: 700 }}>Écart</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right', color: '#475569', fontWeight: 700 }}>Évolution</th>
                </tr>
              </thead>
              <tbody>
                {schoolRecap.length === 0 ? (
                  <tr><td colSpan={6} style={{ padding: '40px 20px', textAlign: 'center', color: '#94a3b8' }}>Aucune commande école sur cette année scolaire</td></tr>
                ) : schoolRecap.map(row => {
                  const diff = row.current - row.previous;
                  const pct = row.previous > 0 ? (diff / row.previous) * 100 : null;
                  const open = expandedSchools.includes(row.school);
                  const ordersTable = (orders: ConsumableRequest[], label: string) => (
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>
                        {label} ({orders.length} commande{orders.length > 1 ? 's' : ''})
                      </div>
                      {orders.length === 0 ? (
                        <div style={{ fontSize: 12, color: '#94a3b8', padding: '4px 0' }}>Aucune commande</div>
                      ) : (
                        <table style={{ width: '100%', fontSize: 12.5, borderCollapse: 'collapse' }}>
                          <thead>
                            <tr style={{ color: '#64748b', borderBottom: '1px solid #e2e8f0' }}>
                              <th style={{ textAlign: 'left', padding: '5px 8px', fontWeight: 700 }}>Date</th>
                              <th style={{ textAlign: 'left', padding: '5px 8px', fontWeight: 700 }}>N° commande</th>
                              <th style={{ textAlign: 'left', padding: '5px 8px', fontWeight: 700 }}>Articles</th>
                              <th style={{ textAlign: 'right', padding: '5px 8px', fontWeight: 700 }}>Montant</th>
                            </tr>
                          </thead>
                          <tbody>
                            {orders.map(o => (
                              <tr key={o.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '5px 8px', color: '#334155', whiteSpace: 'nowrap' }}>
                                  {new Date(o.date_commande).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}
                                </td>
                                <td style={{ padding: '5px 8px', color: '#3b82f6', fontWeight: 600 }}>{o.order_number || `#${o.id}`}</td>
                                <td style={{ padding: '5px 8px', color: '#64748b' }}>
                                  {(o.articles || []).map(a => `${a.article} ×${a.quantite}`).join(' · ') || '—'}
                                </td>
                                <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700, color: '#1e293b', whiteSpace: 'nowrap' }}>
                                  {Number(o.total_amount_ttc || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  );
                  return (
                    <React.Fragment key={row.school}>
                      <tr
                        onClick={() => toggleSchool(row.school)}
                        style={{ borderBottom: '1px solid #f1f5f9', cursor: 'pointer', background: open ? '#f8fafc' : 'white' }}
                      >
                        <td style={{ padding: '12px 16px', fontWeight: 700, color: '#1e293b' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                            <ChevronRight size={16} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: '0.15s' }} />
                            {row.school}
                          </span>
                        </td>
                        <td style={{ padding: '12px 16px', color: '#64748b', fontSize: 12.5 }}>{formatOrgName(row.direction) || '—'}</td>
                        <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#1e293b' }}>
                          {row.current.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                          <div style={{ fontSize: 11, fontWeight: 500, color: '#94a3b8' }}>{row.currentCount} cmd</div>
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right', color: '#64748b' }}>
                          {row.previous.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                          <div style={{ fontSize: 11, color: '#94a3b8' }}>{row.previousCount} cmd</div>
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: diff > 0 ? '#b91c1c' : diff < 0 ? '#15803d' : '#64748b' }}>
                          {diff > 0 ? '+' : ''}{diff.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: pct == null ? '#94a3b8' : pct > 0 ? '#b91c1c' : pct < 0 ? '#15803d' : '#64748b' }}>
                          {pct == null ? '—' : `${pct > 0 ? '+' : ''}${pct.toFixed(1)} %`}
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={6} style={{ padding: '12px 20px 14px 44px', background: '#fcfdff', borderBottom: '1px solid #e2e8f0' }}>
                            {ordersTable(row.currentRequests, `Commandes ${selectedSchoolYear}`)}
                            {ordersTable(row.previousRequests, `Commandes ${previousSchoolYear || 'N-1'}`)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                {schoolRecap.length > 0 && (
                  <tr style={{ background: '#f8fafc', borderTop: '2px solid #e2e8f0', fontWeight: 800 }}>
                    <td style={{ padding: '14px 16px', color: '#0f172a' }} colSpan={2}>Total écoles</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', color: '#0f172a' }}>{schoolCurrentTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', color: '#475569' }}>{schoolPreviousTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €</td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', color: schoolCurrentTotal > schoolPreviousTotal ? '#b91c1c' : '#15803d' }}>
                      {schoolCurrentTotal - schoolPreviousTotal > 0 ? '+' : ''}{(schoolCurrentTotal - schoolPreviousTotal).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                    </td>
                    <td style={{ padding: '14px 16px', textAlign: 'right', color: schoolPreviousTotal > 0 && schoolCurrentTotal > schoolPreviousTotal ? '#b91c1c' : '#15803d' }}>
                      {schoolPreviousTotal > 0 ? `${schoolCurrentTotal >= schoolPreviousTotal ? '+' : ''}${(((schoolCurrentTotal - schoolPreviousTotal) / schoolPreviousTotal) * 100).toFixed(1)} %` : '—'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : recapMode === 'details' ? (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                  <th style={{ width: 40 }}></th>
                  <th style={{ padding: '14px 16px', textAlign: 'left', color: '#475569', fontWeight: 700 }}>Date</th>
                  <th style={{ padding: '14px 16px', textAlign: 'left', color: '#475569', fontWeight: 700 }}>Direction / Service</th>
                  <th style={{ padding: '14px 16px', textAlign: 'left', color: '#475569', fontWeight: 700 }}>N° Commande</th>
                  <th style={{ padding: '14px 16px', textAlign: 'left', color: '#475569', fontWeight: 700 }}>Type</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right', color: '#475569', fontWeight: 700 }}>Montant TTC</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.length === 0 ? (
                  <tr><td colSpan={6} style={{ padding: '40px 20px', textAlign: 'center', color: '#94a3b8' }}>Aucune commande</td></tr>
                ) : (
                  filteredRequests.map(r => (
                    <React.Fragment key={r.id}>
                      <tr 
                        onClick={() => toggleRequest(r.id)}
                        style={{ borderBottom: '1px solid #f1f5f9', cursor: 'pointer' }}
                        onMouseEnter={e => (e.currentTarget.style.background = '#f8fafc')}
                        onMouseLeave={e => (e.currentTarget.style.background = 'white')}
                      >
                        <td style={{ textAlign: 'center', color: '#94a3b8' }}>
                          {expandedRequests.includes(r.id) ? <ChevronRight size={16} style={{ transform: 'rotate(90deg)', transition: '0.2s' }} /> : <ChevronRight size={16} style={{ transition: '0.2s' }} />}
                        </td>
                        <td style={{ padding: '12px 16px', color: '#1e293b', fontWeight: 500 }}>{new Date(r.date_commande).toLocaleDateString('fr-FR')}</td>
                        <td style={{ padding: '12px 16px' }}>
                          <p style={{ margin: 0, fontWeight: 700, color: '#1e293b' }}>{formatOrgName(r.direction)}</p>
                          <p style={{ margin: 0, fontSize: 12, color: '#64748b' }}>{formatOrgName(r.service)}</p>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <span style={{ fontWeight: 600, color: '#3b82f6' }}>{r.order_number}</span>
                          <p style={{ margin: 0, fontSize: 11, color: '#94a3b8' }}>{r.tier}</p>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {r.is_school ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 8px', borderRadius: 6, background: '#fef3c7', color: '#92400e', fontSize: 11, fontWeight: 700 }}>
                              <Building2 size={12} /> École
                            </span>
                          ) : <span style={{ fontSize: 11, color: '#94a3b8' }}>Standard</span>}
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#1e293b' }}>
                          {Number(r.total_amount_ttc).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                        </td>
                      </tr>
                      {expandedRequests.includes(r.id) && (
                        <tr style={{ background: '#f1f5f9' }}>
                          <td colSpan={6} style={{ padding: '12px 24px' }}>
                            <div style={{ background: 'white', borderRadius: 8, padding: 12, border: '1px solid #e2e8f0' }}>
                              <p style={{ margin: '0 0 8px', fontSize: 12, fontWeight: 700, color: '#64748b' }}>Contenu de la commande :</p>
                              <table style={{ width: '100%', fontSize: 13 }}>
                                <tbody>
                                  {r.articles.map((art, idx) => (
                                    <tr key={idx}>
                                      <td style={{ padding: '4px 0', color: '#1e293b', fontWeight: 600 }}>{art.article}</td>
                                      <td style={{ padding: '4px 0', textAlign: 'right', color: 'var(--primary-color)', fontWeight: 700 }}>×{art.quantite}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <div style={{ fontSize: 14 }}>
              <div style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', display: 'grid', gridTemplateColumns: '1fr 180px', padding: '14px 16px', fontWeight: 700, color: '#475569' }}>
                <div>Direction / Service</div>
                <div style={{ textAlign: 'right' }}>
                  Montant {amountMode === 'month'
                    ? `— ${new Date(selectedMonth + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`
                    : `cumulé ${selectedYear}`}
                </div>
              </div>
              {Object.keys(globalData).length === 0 ? (
                <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Aucune donnée à afficher</div>
              ) : (
                Object.keys(globalData).sort().map(dir => (
                  <div key={dir}>
                    <div 
                      onClick={() => toggleDirection(dir)}
                      style={{ display: 'grid', gridTemplateColumns: '1fr 180px', padding: '14px 16px', borderBottom: '1px solid #f1f5f9', cursor: 'pointer', background: expandedDirections.includes(dir) ? '#f8fafc' : 'white' }}
                      onMouseEnter={e => !expandedDirections.includes(dir) && (e.currentTarget.style.background = '#f8fafc')}
                      onMouseLeave={e => !expandedDirections.includes(dir) && (e.currentTarget.style.background = 'white')}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {expandedDirections.includes(dir) ? <ChevronRight size={16} style={{ transform: 'rotate(90deg)' }} /> : <ChevronRight size={16} />}
                        <span style={{ fontWeight: 700, color: '#1e293b' }}>{dir}</span>
                      </div>
                      <div style={{ textAlign: 'right', fontWeight: 800, color: 'var(--secondary-color)' }}>
                        {globalData[dir].total.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                      </div>
                    </div>
                    {expandedDirections.includes(dir) && Object.keys(globalData[dir].services).sort().map(svc => (
                      <div key={svc} style={{ display: 'grid', gridTemplateColumns: '1fr 180px', padding: '10px 16px 10px 42px', borderBottom: '1px solid #f1f5f9', background: '#fcfdfe' }}>
                        <div style={{ color: '#64748b', fontSize: 13 }}>{svc}</div>
                        <div style={{ textAlign: 'right', fontWeight: 600, color: '#1e293b', fontSize: 13 }}>
                          {globalData[dir].services[svc].toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €
                        </div>
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ConsommablesManagement;
