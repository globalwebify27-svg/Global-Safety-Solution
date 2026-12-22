"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { useAuthStore } from "@/store/auth";
import { API_BASE_URL } from "@/lib/config";
import { Button } from "@/components/ui/button";
import { Plus, User, Mail, Phone, FileText, Building2, MapPin, Briefcase, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Task {
  id: string;
  title: string;
  status: string;
}

interface WorkOrder {
  id: string;
  work_order_no: string;
  status: string;
}

interface Project {
  id: string;
  name: string;
  status: string;
  tasks?: Task[];
  work_orders?: WorkOrder[];
}

interface Inspection {
  id: string;
  status: string;
}

interface ClientAddressItem {
  id?: string;
  label?: string;
  address_line: string;
  city?: string;
  state?: string;
  country?: string;
  pincode?: string;
  is_primary?: boolean;
}

interface Client {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  contact_person?: string;
  contact_designation?: string;
  gst_number?: string;
  pan_number?: string;
  industry?: string;
  billing_address?: string;
  city?: string;
  state?: string;
  country?: string;
  pincode?: string;
  is_active: boolean;
  assigned_staff?: {
    id: string;
    name: string;
    email: string;
    designation?: string;
  };
  projects?: Project[];
  inspections?: Inspection[];
  contacts?: {
    id?: string;
    name: string;
    designation?: string;
    email?: string;
    phone?: string;
    is_primary?: boolean;
  }[];
  addresses?: ClientAddressItem[];
}

function getClientWorkStats(client: Client) {
  let done = 0;
  let pending = 0;

  // 1. Projects
  if (client.projects) {
    client.projects.forEach((p) => {
      if (p.status === 'COMPLETED') {
        done++;
      } else {
        pending++;
      }

      // 2. Tasks
      if (p.tasks) {
        p.tasks.forEach((t) => {
          if (t.status === 'DONE') {
            done++;
          } else {
            pending++;
          }
        });
      }

      // 3. Work Orders
      if (p.work_orders) {
        p.work_orders.forEach((w) => {
          if (w.status === 'COMPLETED') {
            done++;
          } else {
            pending++;
          }
        });
      }
    });
  }

  // 4. Inspections
  if (client.inspections) {
    client.inspections.forEach((i) => {
      if (i.status === 'COMPLETED') {
        done++;
      } else {
        pending++;
      }
    });
  }

  const total = done + pending;
  const percentage = total > 0 ? Math.round((done / total) * 100) : 0;

  return { done, pending, total, percentage };
}

export default function ClientsPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const { user, token } = useAuthStore();

  const userPermissions = new Set<string>();
  if (user?.roles) {
    user.roles.forEach((ur: any) => {
      if (ur.role && ur.role.permissions) {
        ur.role.permissions.forEach((rp: any) => {
          if (rp.permission && rp.permission.name) {
            userPermissions.add(rp.permission.name);
          }
        });
      }
    });
  }
  const isSuperAdmin = user?.email === "admin@globalsafety.com" || user?.email === "amrvbloggers@gmail.com" || user?.role === "SUPER_ADMIN";
  const canManageClients = isSuperAdmin || userPermissions.has("MANAGE_CLIENTS");

  const [formData, setFormData] = useState({ 
    name: '', 
    email: '', 
    phone: '', 
    gst_number: '', 
    pan_number: '', 
    industry: '', 
    city: '',
    state: '',
    billing_address: '',
    assigned_staff_id: '',
    contacts: [{ name: '', designation: '', email: '', phone: '', is_primary: true }],
    addresses: [{ label: 'Head Office', address_line: '', city: '', state: '', country: 'India', pincode: '', is_primary: true }]
  });
  const [activeTab, setActiveTab] = useState("basic");
  const [submitting, setSubmitting] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [editFormData, setEditFormData] = useState({ 
    name: '', 
    email: '', 
    phone: '', 
    gst_number: '', 
    pan_number: '', 
    industry: '', 
    city: '',
    state: '',
    billing_address: '',
    assigned_staff_id: '',
    contacts: [{ name: '', designation: '', email: '', phone: '', is_primary: true }],
    addresses: [{ label: 'Head Office', address_line: '', city: '', state: '', country: 'India', pincode: '', is_primary: true }]
  });
  const [editActiveTab, setEditActiveTab] = useState("basic");

  useEffect(() => {
    fetchClients();
  }, [token]);

  const fetchClients = () => {
    if (!token) {
        // If it mounts but token isn't hydrated yet, we wait.
        // However, if we're indefinitely stuck natively:
        setTimeout(() => setLoading(false), 2000); // Failsafe
        return;
    }
    setLoading(true);
    fetch(`${API_BASE_URL}/clients`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    .then(async (r) => {
      const data = await r.json().catch(() => null);
      if (r.ok && Array.isArray(data)) {
        setClients(data);
      } else {
        console.warn("Failed to load clients data:", r.status, data);
        setClients([]);
      }
      setLoading(false);
    })
    .catch((e) => {
      console.warn("Failed to load clients:", e);
      setClients([]);
      setLoading(false);
    });

    fetch(`${API_BASE_URL}/users`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    .then(r => r.json())
    .then(data => {
      if (Array.isArray(data)) setStaff(data);
    })
    .catch(console.error);

    fetch(`${API_BASE_URL}/leads`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    .then(r => r.json())
    .then(data => {
      if (Array.isArray(data)) setLeads(data);
    })
    .catch(console.error);
  };
  const handleSelectPrimary = (index: number) => {
    const newContacts = formData.contacts.map((c, i) => ({
      ...c,
      is_primary: i === index
    }));
    const primary = newContacts[index];
    setFormData({
      ...formData,
      contacts: newContacts,
      email: primary.email || formData.email,
      phone: primary.phone || formData.phone,
    });
  };

  const handleSelectEditPrimary = (index: number) => {
    const newContacts = editFormData.contacts.map((c, i) => ({
      ...c,
      is_primary: i === index
    }));
    const primary = newContacts[index];
    setEditFormData({
      ...editFormData,
      contacts: newContacts,
      email: primary.email || editFormData.email,
      phone: primary.phone || editFormData.phone,
    });
  };

  const handleSelectPrimaryAddress = (index: number) => {
    const newAddresses = formData.addresses.map((a, i) => ({
      ...a,
      is_primary: i === index
    }));
    const primary = newAddresses[index];
    setFormData({
      ...formData,
      addresses: newAddresses,
      billing_address: primary.address_line || formData.billing_address,
      city: primary.city || formData.city,
      state: primary.state || formData.state,
    });
  };

  const handleSelectEditPrimaryAddress = (index: number) => {
    const newAddresses = editFormData.addresses.map((a, i) => ({
      ...a,
      is_primary: i === index
    }));
    const primary = newAddresses[index];
    setEditFormData({
      ...editFormData,
      addresses: newAddresses,
      billing_address: primary.address_line || editFormData.billing_address,
      city: primary.city || editFormData.city,
      state: primary.state || editFormData.state,
    });
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSubmitting(true);
    try {
      const validAddresses = formData.addresses
        .map(a => ({
          label: a.label.trim() || undefined,
          address_line: a.address_line.trim() || "",
          city: a.city.trim() || undefined,
          state: a.state.trim() || undefined,
          country: a.country.trim() || undefined,
          pincode: a.pincode.trim() || undefined,
          is_primary: !!a.is_primary,
        }))
        .filter(a => a.address_line || a.city || a.state || a.pincode);
      const primaryAddr = validAddresses.find(a => a.is_primary) || validAddresses[0];

      const cleanFormData = {
        name: formData.name.trim(),
        email: formData.email.trim() || undefined,
        phone: formData.phone.trim() || undefined,
        gst_number: formData.gst_number.trim() || undefined,
        pan_number: formData.pan_number.trim() || undefined,
        industry: formData.industry.trim() || undefined,
        city: primaryAddr?.city || formData.city.trim() || undefined,
        state: primaryAddr?.state || formData.state.trim() || undefined,
        billing_address: primaryAddr?.address_line || formData.billing_address.trim() || undefined,
        country: primaryAddr?.country || undefined,
        pincode: primaryAddr?.pincode || undefined,
        assigned_staff_id: formData.assigned_staff_id || undefined,
        is_active: true,
        addresses: validAddresses,
        contacts: formData.contacts
          .map(c => ({
            name: c.name.trim() || undefined,
            designation: c.designation.trim() || undefined,
            email: c.email.trim() || undefined,
            phone: c.phone.trim() || undefined,
            is_primary: !!c.is_primary,
          }))
          .filter(c => c.name || c.email || c.phone)
      };

      const res = await fetch(`${API_BASE_URL}/clients`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}` 
        },
        body: JSON.stringify(cleanFormData)
      });
      if (res.ok) {
        setOpen(false);
        setFormData({ name: '', email: '', phone: '', gst_number: '', pan_number: '', industry: '', city: '', state: '', billing_address: '', assigned_staff_id: '', contacts: [{ name: '', designation: '', email: '', phone: '', is_primary: true }], addresses: [{ label: 'Head Office', address_line: '', city: '', state: '', country: 'India', pincode: '', is_primary: true }] });
        setActiveTab("basic");
        fetchClients();
      } else {
        const errData = await res.json().catch(() => ({}));
        const errMsg = errData.message 
          ? (Array.isArray(errData.message) ? errData.message.join(", ") : errData.message)
          : "Failed to create client";
        alert(`Failed to create client: ${errMsg}`);
      }
    } catch(err) {
      alert("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !editingClient) return;
    setSubmitting(true);
    try {
      const validAddresses = editFormData.addresses
        .map(a => ({
          label: a.label.trim() || undefined,
          address_line: a.address_line.trim() || "",
          city: a.city.trim() || undefined,
          state: a.state.trim() || undefined,
          country: a.country.trim() || undefined,
          pincode: a.pincode.trim() || undefined,
          is_primary: !!a.is_primary,
        }))
        .filter(a => a.address_line || a.city || a.state || a.pincode);
      const primaryAddr = validAddresses.find(a => a.is_primary) || validAddresses[0];

      const cleanFormData = {
        name: editFormData.name.trim(),
        email: editFormData.email.trim() || null,
        phone: editFormData.phone.trim() || null,
        gst_number: editFormData.gst_number.trim() || null,
        pan_number: editFormData.pan_number.trim() || null,
        industry: editFormData.industry.trim() || null,
        city: primaryAddr?.city ?? (editFormData.city.trim() || null),
        state: primaryAddr?.state ?? (editFormData.state.trim() || null),
        billing_address: primaryAddr ? (primaryAddr.address_line || null) : (editFormData.billing_address.trim() || null),
        country: primaryAddr?.country ?? undefined,
        pincode: primaryAddr?.pincode ?? undefined,
        assigned_staff_id: editFormData.assigned_staff_id || null,
        addresses: validAddresses,
        contacts: editFormData.contacts
          .map(c => ({
            name: c.name.trim() || undefined,
            designation: c.designation.trim() || undefined,
            email: c.email.trim() || undefined,
            phone: c.phone.trim() || undefined,
            is_primary: !!c.is_primary,
          }))
          .filter(c => c.name || c.email || c.phone)
      };

      const res = await fetch(`${API_BASE_URL}/clients/${editingClient.id}`, {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}` 
        },
        body: JSON.stringify(cleanFormData)
      });
      if (res.ok) {
        setEditOpen(false);
        setEditingClient(null);
        setEditActiveTab("basic");
        fetchClients();
      } else {
        const errData = await res.json().catch(() => ({}));
        const errMsg = errData.message 
          ? (Array.isArray(errData.message) ? errData.message.join(", ") : errData.message)
          : "Failed to update client";
        alert(`Failed to update client: ${errMsg}`);
      }
    } catch(err) {
      alert("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredClients = useMemo(() => {
    return clients.filter((c) => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      
      // Check main client details
      if (c.name.toLowerCase().includes(q)) return true;
      if (c.email?.toLowerCase().includes(q)) return true;
      if (c.gst_number?.toLowerCase().includes(q)) return true;
      if (c.industry?.toLowerCase().includes(q)) return true;
      if (c.city?.toLowerCase().includes(q)) return true;
      
      // Check assigned officer
      if (c.assigned_staff?.name.toLowerCase().includes(q)) return true;

      // Check nested projects and work orders
      if (c.projects) {
        for (const p of c.projects) {
          if (p.name.toLowerCase().includes(q)) return true;
          if (p.work_orders) {
            for (const w of p.work_orders) {
              if (w.work_order_no.toLowerCase().includes(q)) return true;
            }
          }
        }
      }

      return false;
    });
  }, [clients, searchQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-foreground to-muted-foreground">
          Clients Directory
        </h1>
        
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
          <div className="relative w-full sm:w-64 md:w-80">
            <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
            <Input 
              placeholder="Search by client, officer, order ID..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 bg-card border-border shadow-sm focus:ring-primary w-full"
            />
          </div>
          
          {canManageClients && (
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger render={<Button className="w-full sm:w-auto bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg shadow-primary/20 h-10 px-6 py-2 rounded-md font-semibold inline-flex items-center justify-center text-sm transition-colors" />}>
                <Plus className="w-4 h-4 mr-2" /> Add Client
              </DialogTrigger>
              <DialogContent className="sm:max-w-[700px] bg-card border-border text-foreground shadow-2xl">
            <DialogHeader>
              <DialogTitle className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-teal-500">
                Onboard Enterprise Client
              </DialogTitle>
              <DialogDescription className="text-muted-foreground">
                Enter the comprehensive KYC and compliance data for the new organization.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreateClient} className="mt-4">
              {/* Tab Navigation */}
              <div className="flex space-x-1 rounded-xl bg-muted p-1 mb-6">
                <button
                  type="button"
                  onClick={() => setActiveTab('basic')}
                  className={`w-full rounded-lg py-2.5 text-sm font-medium leading-5 ${activeTab === 'basic' ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:bg-white/[0.12] hover:text-foreground'}`}
                >
                  Basic Info
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('address')}
                  className={`w-full rounded-lg py-2.5 text-sm font-medium leading-5 ${activeTab === 'address' ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:bg-white/[0.12] hover:text-foreground'}`}
                >
                  Address
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('contacts')}
                  className={`w-full rounded-lg py-2.5 text-sm font-medium leading-5 ${activeTab === 'contacts' ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:bg-white/[0.12] hover:text-foreground'}`}
                >
                  Contacts
                </button>
              </div>

              {/* Basic Tab */}
              {activeTab === 'basic' && (
                <div className="grid grid-cols-2 gap-6">
                  {/* Left Column */}
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="org_name" className="text-foreground/80">Organization Name *</Label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <input 
                          id="org_name" 
                          name="org_name" 
                          list="leads-list"
                          autoComplete="off" 
                          value={formData.name} 
                          onChange={(e) => {
                            const val = e.target.value;
                            const matchedLead = leads.find(l => l.company_name === val);
                            if (matchedLead) {
                              setFormData({
                                ...formData,
                                name: val,
                                email: matchedLead.email || formData.email,
                                phone: matchedLead.phone || formData.phone,
                                industry: matchedLead.source || formData.industry,
                              });
                            } else {
                              setFormData({...formData, name: val});
                            }
                          }} 
                          className="w-full pl-9 h-10 bg-background border border-border rounded-md text-foreground focus:ring-2 focus:ring-primary focus:outline-none placeholder:text-muted-foreground/50" 
                          placeholder="Acme Global Inc." 
                          required 
                        />
                        <datalist id="leads-list">
                          {leads.map((l) => (
                            <option key={l.id} value={l.company_name}>
                              {l.contact_person ? `${l.company_name} (${l.contact_person})` : l.company_name}
                            </option>
                          ))}
                        </datalist>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="assigned_staff" className="text-foreground/80">Assigned Safety Officer</Label>
                      <div className="relative">
                        <Briefcase className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <select 
                          id="assigned_staff"
                          value={formData.assigned_staff_id}
                          onChange={(e) => setFormData({...formData, assigned_staff_id: e.target.value})}
                          className="w-full pl-9 h-10 bg-background border border-border rounded-md text-foreground focus:ring-2 focus:ring-primary focus:outline-none appearance-none"
                        >
                          <option value="">Select Safety Officer (Optional)</option>
                          {staff.map((s: any) => (
                            <option key={s.id} value={s.id}>{s.name} ({s.designation || 'Safety Officer'})</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="industry" className="text-foreground/80">Industry</Label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <Input id="industry" value={formData.industry} onChange={(e) => setFormData({...formData, industry: e.target.value})} className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50" placeholder="Manufacturing" />
                      </div>
                    </div>
                  </div>

                  {/* Right Column */}
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="email" className="text-foreground/80">Primary Org Email</Label>
                      <div className="relative">
                        <Mail className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <Input id="email" type="email" value={formData.email} onChange={(e) => setFormData({...formData, email: e.target.value})} className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50" placeholder="contact@acme.com" />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="phone" className="text-foreground/80">Primary Org Phone</Label>
                      <div className="relative">
                        <Phone className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <Input id="phone" type="tel" value={formData.phone} onChange={(e) => setFormData({...formData, phone: e.target.value})} className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50" placeholder="+91 98765 43210" />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="gst" className="text-foreground/80">GST Number</Label>
                      <div className="relative">
                        <FileText className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <Input id="gst" value={formData.gst_number} onChange={(e) => setFormData({...formData, gst_number: e.target.value})} className="pl-9 bg-background border-border text-foreground uppercase placeholder:text-muted-foreground/50" placeholder="22AAAAA0000A1Z5" />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="pan" className="text-foreground/80">PAN Number</Label>
                      <div className="relative">
                        <FileText className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <Input id="pan" value={formData.pan_number} onChange={(e) => setFormData({...formData, pan_number: e.target.value})} className="pl-9 bg-background border-border text-foreground uppercase placeholder:text-muted-foreground/50" placeholder="ABCDE1234F" />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Address Tab */}
              {activeTab === 'address' && (
                <div className="space-y-6 max-h-[55vh] overflow-y-auto pr-1">
                  {formData.addresses.map((addr, index) => (
                    <div key={index} className="p-4 rounded-xl border border-border bg-accent/5 relative space-y-4">
                      {index > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const newAddresses = [...formData.addresses];
                            const removedWasPrimary = newAddresses[index].is_primary;
                            newAddresses.splice(index, 1);
                            if (removedWasPrimary && newAddresses.length > 0) {
                              newAddresses[0].is_primary = true;
                            }
                            setFormData({ ...formData, addresses: newAddresses });
                          }}
                          className="absolute top-4 right-4 text-muted-foreground hover:text-red-500 text-sm font-medium"
                        >
                          Remove
                        </button>
                      )}

                      <div className="space-y-2">
                        <Label className="text-foreground/80">Address Label / Site Name</Label>
                        <div className="relative">
                          <Building2 className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input
                            value={addr.label}
                            onChange={(e) => {
                              const newAddresses = [...formData.addresses];
                              newAddresses[index].label = e.target.value;
                              setFormData({ ...formData, addresses: newAddresses });
                            }}
                            className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                            placeholder="e.g. Head Office, Plant 2, Warehouse"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label className="text-foreground/80">Organization Address</Label>
                        <div className="relative">
                          <MapPin className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input
                            value={addr.address_line}
                            onChange={(e) => {
                              const newAddresses = [...formData.addresses];
                              newAddresses[index].address_line = e.target.value;
                              setFormData({ ...formData, addresses: newAddresses });
                            }}
                            className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                            placeholder="123 Corporate Park, Main Street"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label className="text-foreground/80">City</Label>
                          <div className="relative">
                            <MapPin className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input
                              value={addr.city}
                              onChange={(e) => {
                                const newAddresses = [...formData.addresses];
                                newAddresses[index].city = e.target.value;
                                setFormData({ ...formData, addresses: newAddresses });
                              }}
                              className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                              placeholder="Mumbai"
                            />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-foreground/80">State / District</Label>
                          <div className="relative">
                            <MapPin className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input
                              value={addr.state}
                              onChange={(e) => {
                                const newAddresses = [...formData.addresses];
                                newAddresses[index].state = e.target.value;
                                setFormData({ ...formData, addresses: newAddresses });
                              }}
                              className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                              placeholder="Maharashtra"
                            />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-foreground/80">Pincode</Label>
                          <Input
                            value={addr.pincode}
                            onChange={(e) => {
                              const newAddresses = [...formData.addresses];
                              newAddresses[index].pincode = e.target.value;
                              setFormData({ ...formData, addresses: newAddresses });
                            }}
                            className="bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                            placeholder="834001"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label className="text-foreground/80">Country</Label>
                          <Input
                            value={addr.country}
                            onChange={(e) => {
                              const newAddresses = [...formData.addresses];
                              newAddresses[index].country = e.target.value;
                              setFormData({ ...formData, addresses: newAddresses });
                            }}
                            className="bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                            placeholder="India"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-border/40">
                        <input
                          type="radio"
                          id={`primary-addr-onboard-${index}`}
                          name="primary-addr-onboard"
                          checked={!!addr.is_primary}
                          onChange={() => handleSelectPrimaryAddress(index)}
                          className="h-4 w-4 border-border text-primary focus:ring-primary accent-emerald-500 cursor-pointer"
                        />
                        <Label htmlFor={`primary-addr-onboard-${index}`} className="text-xs font-bold text-foreground cursor-pointer flex items-center gap-1.5">
                          {addr.is_primary ? (
                            <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border border-emerald-500/20">Primary Address</span>
                          ) : (
                            <span className="text-muted-foreground hover:text-foreground transition-colors">Set as Primary Address</span>
                          )}
                        </Label>
                      </div>
                    </div>
                  ))}

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setFormData({
                        ...formData,
                        addresses: [
                          ...formData.addresses,
                          { label: '', address_line: '', city: '', state: '', country: 'India', pincode: '', is_primary: false }
                        ]
                      });
                    }}
                    className="w-full border-dashed border-2 text-primary hover:text-primary hover:bg-primary/5"
                  >
                    <Plus className="w-4 h-4 mr-2" /> Add More Address
                  </Button>
                </div>
              )}

              {/* Contacts Tab */}
              {activeTab === 'contacts' && (
                <div className="space-y-6">
                  {formData.contacts.map((contact, index) => (
                    <div key={index} className="p-4 rounded-xl border border-border bg-accent/5 relative space-y-4">
                      {index > 0 && (
                        <button 
                          type="button" 
                          onClick={() => {
                            const newContacts = [...formData.contacts];
                            newContacts.splice(index, 1);
                            setFormData({...formData, contacts: newContacts});
                          }}
                          className="absolute top-4 right-4 text-muted-foreground hover:text-red-500 text-sm font-medium"
                        >
                          Remove
                        </button>
                      )}
                      
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label className="text-foreground/80">Contact Person Name</Label>
                          <div className="relative">
                            <User className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input 
                              value={contact.name} 
                              onChange={(e) => {
                                const newContacts = [...formData.contacts];
                                newContacts[index].name = e.target.value;
                                setFormData({...formData, contacts: newContacts});
                              }} 
                              className="pl-9 bg-background border-border text-foreground" placeholder="John Doe" 
                            />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-foreground/80">Designation</Label>
                          <div className="relative">
                            <Briefcase className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input 
                              value={contact.designation} 
                              onChange={(e) => {
                                const newContacts = [...formData.contacts];
                                newContacts[index].designation = e.target.value;
                                setFormData({...formData, contacts: newContacts});
                              }} 
                              className="pl-9 bg-background border-border text-foreground" placeholder="Manager" 
                            />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-foreground/80">Email</Label>
                          <div className="relative">
                            <Mail className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input 
                              type="email"
                              value={contact.email} 
                              onChange={(e) => {
                                const newContacts = [...formData.contacts];
                                newContacts[index].email = e.target.value;
                                setFormData({...formData, contacts: newContacts});
                              }} 
                              className="pl-9 bg-background border-border text-foreground" placeholder="john@acme.com" 
                            />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label className="text-foreground/80">Phone</Label>
                          <div className="relative">
                            <Phone className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input 
                              type="tel"
                              value={contact.phone} 
                              onChange={(e) => {
                                const newContacts = [...formData.contacts];
                                newContacts[index].phone = e.target.value;
                                setFormData({...formData, contacts: newContacts});
                              }} 
                              className="pl-9 bg-background border-border text-foreground" placeholder="+91..." 
                            />
                          </div>
                        </div>
                        <div className="space-y-2 col-span-2">
                          <div className="flex items-center gap-2 pt-2 border-t border-border/40">
                            <input 
                              type="radio" 
                              id={`primary-onboard-${index}`}
                              name="primary-onboard"
                              checked={!!contact.is_primary}
                              onChange={() => handleSelectPrimary(index)}
                              className="h-4 w-4 border-border text-primary focus:ring-primary accent-emerald-500 cursor-pointer"
                            />
                            <Label htmlFor={`primary-onboard-${index}`} className="text-xs font-bold text-foreground cursor-pointer flex items-center gap-1.5">
                              {contact.is_primary ? (
                                <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border border-emerald-500/20">Primary Contact</span>
                              ) : (
                                <span className="text-muted-foreground hover:text-foreground transition-colors">Set as Primary Contact</span>
                              )}
                            </Label>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                  
                  <Button 
                    type="button" 
                    variant="outline" 
                    onClick={() => {
                      setFormData({
                        ...formData,
                        contacts: [...formData.contacts, { name: '', designation: '', email: '', phone: '', is_primary: false }]
                      });
                    }}
                    className="w-full border-dashed border-2 text-primary hover:text-primary hover:bg-primary/5"
                  >
                    <Plus className="w-4 h-4 mr-2" /> Add Another Contact Person
                  </Button>
                </div>
              )}

              <DialogFooter className="mt-8 border-t border-border pt-6">
                <Button variant="ghost" type="button" onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground hover:bg-accent/10 mr-2">
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting} className="bg-gradient-to-r from-blue-600 to-teal-500 hover:from-blue-500 hover:to-teal-400 text-white min-w-[120px] shadow-lg shadow-blue-500/20 font-semibold border-0">
                  {submitting ? 'Saving...' : 'Finalize & Secure Data'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        )}

        {canManageClients && editOpen && editingClient && (
          <Dialog open={editOpen} onOpenChange={setEditOpen}>
            <DialogContent className="sm:max-w-[700px] bg-card border-border text-foreground shadow-2xl">
              <DialogHeader>
                <DialogTitle className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-teal-500">
                  Edit Enterprise Client
                </DialogTitle>
                <DialogDescription className="text-muted-foreground">
                  Update KYC, compliance, or contact details for the organization.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleUpdateClient} className="mt-4">
                {/* Tab Navigation */}
                <div className="flex space-x-1 rounded-xl bg-muted p-1 mb-6">
                  <button
                    type="button"
                    onClick={() => setEditActiveTab('basic')}
                    className={`w-full rounded-lg py-2.5 text-sm font-medium leading-5 ${editActiveTab === 'basic' ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:bg-white/[0.12] hover:text-foreground'}`}
                  >
                    Basic Info
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditActiveTab('address')}
                    className={`w-full rounded-lg py-2.5 text-sm font-medium leading-5 ${editActiveTab === 'address' ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:bg-white/[0.12] hover:text-foreground'}`}
                  >
                    Address
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditActiveTab('contacts')}
                    className={`w-full rounded-lg py-2.5 text-sm font-medium leading-5 ${editActiveTab === 'contacts' ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:bg-white/[0.12] hover:text-foreground'}`}
                  >
                    Contacts
                  </button>
                </div>

                {/* Basic Tab */}
                {editActiveTab === 'basic' && (
                  <div className="grid grid-cols-2 gap-6">
                    {/* Left Column */}
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="edit_org_name" className="text-foreground/80">Organization Name *</Label>
                        <div className="relative">
                          <Building2 className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input 
                            id="edit_org_name" 
                            value={editFormData.name} 
                            onChange={(e) => setEditFormData({...editFormData, name: e.target.value})} 
                            className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50" 
                            placeholder="Acme Global Inc." 
                            required 
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="edit_assigned_staff" className="text-foreground/80">Assigned Safety Officer</Label>
                        <div className="relative">
                          <Briefcase className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <select 
                            id="edit_assigned_staff"
                            value={editFormData.assigned_staff_id || ""}
                            onChange={(e) => setEditFormData({...editFormData, assigned_staff_id: e.target.value})}
                            className="w-full pl-9 h-10 bg-background border border-border rounded-md text-foreground focus:ring-2 focus:ring-primary focus:outline-none appearance-none"
                          >
                            <option value="">Select Safety Officer (Optional)</option>
                            {staff.map((s: any) => (
                              <option key={s.id} value={s.id}>{s.name} ({s.designation || 'Safety Officer'})</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="edit_industry" className="text-foreground/80">Industry</Label>
                        <div className="relative">
                          <Building2 className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input id="edit_industry" value={editFormData.industry} onChange={(e) => setEditFormData({...editFormData, industry: e.target.value})} className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50" placeholder="Manufacturing" />
                        </div>
                      </div>
                    </div>

                    {/* Right Column */}
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="edit_email" className="text-foreground/80">Primary Org Email</Label>
                        <div className="relative">
                          <Mail className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input id="edit_email" type="email" value={editFormData.email || ""} onChange={(e) => setEditFormData({...editFormData, email: e.target.value})} className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50" placeholder="contact@acme.com" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="edit_phone" className="text-foreground/80">Primary Org Phone</Label>
                        <div className="relative">
                          <Phone className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input id="edit_phone" type="tel" value={editFormData.phone || ""} onChange={(e) => setEditFormData({...editFormData, phone: e.target.value})} className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50" placeholder="+91 98765 43210" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="edit_gst" className="text-foreground/80">GST Number</Label>
                        <div className="relative">
                          <FileText className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input id="edit_gst" value={editFormData.gst_number || ""} onChange={(e) => setEditFormData({...editFormData, gst_number: e.target.value})} className="pl-9 bg-background border-border text-foreground uppercase placeholder:text-muted-foreground/50" placeholder="22AAAAA0000A1Z5" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="edit_pan" className="text-foreground/80">PAN Number</Label>
                        <div className="relative">
                          <FileText className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                          <Input id="edit_pan" value={editFormData.pan_number || ""} onChange={(e) => setEditFormData({...editFormData, pan_number: e.target.value})} className="pl-9 bg-background border-border text-foreground uppercase placeholder:text-muted-foreground/50" placeholder="ABCDE1234F" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Address Tab */}
                {editActiveTab === 'address' && (
                  <div className="space-y-6 max-h-[55vh] overflow-y-auto pr-1">
                    {editFormData.addresses.map((addr, index) => (
                      <div key={index} className="p-4 rounded-xl border border-border bg-accent/5 relative space-y-4">
                        {index > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const newAddresses = [...editFormData.addresses];
                              const removedWasPrimary = newAddresses[index].is_primary;
                              newAddresses.splice(index, 1);
                              if (removedWasPrimary && newAddresses.length > 0) {
                                newAddresses[0].is_primary = true;
                              }
                              setEditFormData({ ...editFormData, addresses: newAddresses });
                            }}
                            className="absolute top-4 right-4 text-muted-foreground hover:text-red-500 text-sm font-medium"
                          >
                            Remove
                          </button>
                        )}

                        <div className="space-y-2">
                          <Label className="text-foreground/80">Address Label / Site Name</Label>
                          <div className="relative">
                            <Building2 className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input
                              value={addr.label || ""}
                              onChange={(e) => {
                                const newAddresses = [...editFormData.addresses];
                                newAddresses[index].label = e.target.value;
                                setEditFormData({ ...editFormData, addresses: newAddresses });
                              }}
                              className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                              placeholder="e.g. Head Office, Plant 2, Warehouse"
                            />
                          </div>
                        </div>

                        <div className="space-y-2">
                          <Label className="text-foreground/80">Organization Address</Label>
                          <div className="relative">
                            <MapPin className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                            <Input
                              value={addr.address_line || ""}
                              onChange={(e) => {
                                const newAddresses = [...editFormData.addresses];
                                newAddresses[index].address_line = e.target.value;
                                setEditFormData({ ...editFormData, addresses: newAddresses });
                              }}
                              className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                              placeholder="123 Corporate Park, Main Street"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label className="text-foreground/80">City</Label>
                            <div className="relative">
                              <MapPin className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                              <Input
                                value={addr.city || ""}
                                onChange={(e) => {
                                  const newAddresses = [...editFormData.addresses];
                                  newAddresses[index].city = e.target.value;
                                  setEditFormData({ ...editFormData, addresses: newAddresses });
                                }}
                                className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                                placeholder="Mumbai"
                              />
                            </div>
                          </div>
                          <div className="space-y-2">
                            <Label className="text-foreground/80">State / District</Label>
                            <div className="relative">
                              <MapPin className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                              <Input
                                value={addr.state || ""}
                                onChange={(e) => {
                                  const newAddresses = [...editFormData.addresses];
                                  newAddresses[index].state = e.target.value;
                                  setEditFormData({ ...editFormData, addresses: newAddresses });
                                }}
                                className="pl-9 bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                                placeholder="Maharashtra"
                              />
                            </div>
                          </div>
                          <div className="space-y-2">
                            <Label className="text-foreground/80">Pincode</Label>
                            <Input
                              value={addr.pincode || ""}
                              onChange={(e) => {
                                const newAddresses = [...editFormData.addresses];
                                newAddresses[index].pincode = e.target.value;
                                setEditFormData({ ...editFormData, addresses: newAddresses });
                              }}
                              className="bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                              placeholder="834001"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label className="text-foreground/80">Country</Label>
                            <Input
                              value={addr.country || ""}
                              onChange={(e) => {
                                const newAddresses = [...editFormData.addresses];
                                newAddresses[index].country = e.target.value;
                                setEditFormData({ ...editFormData, addresses: newAddresses });
                              }}
                              className="bg-background border-border text-foreground placeholder:text-muted-foreground/50"
                              placeholder="India"
                            />
                          </div>
                        </div>

                        <div className="flex items-center gap-2 pt-2 border-t border-border/40">
                          <input
                            type="radio"
                            id={`primary-addr-edit-${index}`}
                            name="primary-addr-edit"
                            checked={!!addr.is_primary}
                            onChange={() => handleSelectEditPrimaryAddress(index)}
                            className="h-4 w-4 border-border text-primary focus:ring-primary accent-emerald-500 cursor-pointer"
                          />
                          <Label htmlFor={`primary-addr-edit-${index}`} className="text-xs font-bold text-foreground cursor-pointer flex items-center gap-1.5">
                            {addr.is_primary ? (
                              <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border border-emerald-500/20">Primary Address</span>
                            ) : (
                              <span className="text-muted-foreground hover:text-foreground transition-colors">Set as Primary Address</span>
                            )}
                          </Label>
                        </div>
                      </div>
                    ))}

                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setEditFormData({
                          ...editFormData,
                          addresses: [
                            ...editFormData.addresses,
                            { label: '', address_line: '', city: '', state: '', country: 'India', pincode: '', is_primary: false }
                          ]
                        });
                      }}
                      className="w-full border-dashed border-2 text-primary hover:text-primary hover:bg-primary/5"
                    >
                      <Plus className="w-4 h-4 mr-2" /> Add More Address
                    </Button>
                  </div>
                )}

                {/* Contacts Tab */}
                {editActiveTab === 'contacts' && (
                  <div className="space-y-6">
                    {editFormData.contacts.map((contact, index) => (
                      <div key={index} className="p-4 rounded-xl border border-border bg-accent/5 relative space-y-4">
                        {index > 0 && (
                          <button 
                            type="button" 
                            onClick={() => {
                              const newContacts = [...editFormData.contacts];
                              newContacts.splice(index, 1);
                              setEditFormData({...editFormData, contacts: newContacts});
                            }}
                            className="absolute top-4 right-4 text-muted-foreground hover:text-red-500 text-sm font-medium"
                          >
                            Remove
                          </button>
                        )}
                        
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label className="text-foreground/80">Contact Person Name</Label>
                            <div className="relative">
                              <User className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                              <Input 
                                value={contact.name || ""} 
                                onChange={(e) => {
                                  const newContacts = [...editFormData.contacts];
                                  newContacts[index].name = e.target.value;
                                  setEditFormData({...editFormData, contacts: newContacts});
                                }} 
                                className="pl-9 bg-background border-border text-foreground" placeholder="John Doe" 
                              />
                            </div>
                          </div>
                          <div className="space-y-2">
                            <Label className="text-foreground/80">Designation</Label>
                            <div className="relative">
                              <Briefcase className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                              <Input 
                                value={contact.designation || ""} 
                                onChange={(e) => {
                                  const newContacts = [...editFormData.contacts];
                                  newContacts[index].designation = e.target.value;
                                  setEditFormData({...editFormData, contacts: newContacts});
                                }} 
                                className="pl-9 bg-background border-border text-foreground" placeholder="Manager" 
                              />
                            </div>
                          </div>
                          <div className="space-y-2">
                            <Label className="text-foreground/80">Email</Label>
                            <div className="relative">
                              <Mail className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                              <Input 
                                type="email"
                                value={contact.email || ""} 
                                onChange={(e) => {
                                  const newContacts = [...editFormData.contacts];
                                  newContacts[index].email = e.target.value;
                                  setEditFormData({...editFormData, contacts: newContacts});
                                }} 
                                className="pl-9 bg-background border-border text-foreground" placeholder="john@acme.com" 
                              />
                            </div>
                          </div>
                          <div className="space-y-2">
                            <Label className="text-foreground/80">Phone</Label>
                            <div className="relative">
                              <Phone className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                              <Input 
                                type="tel"
                                value={contact.phone || ""} 
                                onChange={(e) => {
                                  const newContacts = [...editFormData.contacts];
                                  newContacts[index].phone = e.target.value;
                                  setEditFormData({...editFormData, contacts: newContacts});
                                }} 
                                className="pl-9 bg-background border-border text-foreground" placeholder="+91..." 
                              />
                            </div>
                          </div>
                          <div className="space-y-2 col-span-2">
                            <div className="flex items-center gap-2 pt-2 border-t border-border/40">
                              <input 
                                type="radio" 
                                id={`primary-edit-${index}`}
                                name="primary-edit"
                                checked={!!contact.is_primary}
                                onChange={() => handleSelectEditPrimary(index)}
                                className="h-4 w-4 border-border text-primary focus:ring-primary accent-emerald-500 cursor-pointer"
                              />
                              <Label htmlFor={`primary-edit-${index}`} className="text-xs font-bold text-foreground cursor-pointer flex items-center gap-1.5">
                                {contact.is_primary ? (
                                  <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border border-emerald-500/20">Primary Contact</span>
                                ) : (
                                  <span className="text-muted-foreground hover:text-foreground transition-colors">Set as Primary Contact</span>
                                )}
                              </Label>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                    
                    <Button 
                      type="button" 
                      variant="outline" 
                      onClick={() => {
                        setEditFormData({
                          ...editFormData,
                          contacts: [...editFormData.contacts, { name: '', designation: '', email: '', phone: '', is_primary: false }]
                        });
                      }}
                      className="w-full border-dashed border-2 text-primary hover:text-primary hover:bg-primary/5"
                    >
                      <Plus className="w-4 h-4 mr-2" /> Add Another Contact Person
                    </Button>
                  </div>
                )}

                <DialogFooter className="mt-8 border-t border-border pt-6">
                  <Button variant="ghost" type="button" onClick={() => setEditOpen(false)} className="text-muted-foreground hover:text-foreground hover:bg-accent/10 mr-2">
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting} className="bg-gradient-to-r from-blue-600 to-teal-500 hover:from-blue-500 hover:to-teal-400 text-white min-w-[120px] shadow-lg shadow-blue-500/20 font-semibold border-0">
                    {submitting ? 'Saving...' : 'Save Changes'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
        </div>
      </div>

      {/* Directory Table */}
      <div className="bg-card/50 backdrop-blur-md rounded-xl border border-border overflow-x-auto glass-scrollbar shadow-sm">
        <table className="w-full text-left font-medium min-w-[1100px]">
          <thead className="bg-muted text-muted-foreground text-sm">
            <tr>
              <th className="px-6 py-4 border-b border-border">Client Enterprise</th>
              <th className="px-6 py-4 border-b border-border">Assigned Officer</th>
              <th className="px-6 py-4 border-b border-border">Contact Info</th>
              <th className="px-6 py-4 border-b border-border">Compliance ID (GST)</th>
              <th className="px-6 py-4 border-b border-border">Work Progress</th>
              <th className="px-6 py-4 border-b border-border">Status</th>
              <th className="px-6 py-4 border-b border-border text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-sm">
            {loading ? (
               <tr><td colSpan={7} className="px-6 py-8 text-center text-muted-foreground">Loading clients...</td></tr>
            ) : filteredClients.length === 0 ? (
               <tr><td colSpan={7} className="px-6 py-8 text-center text-muted-foreground">No enterprise clients found in the registry.</td></tr>
            ) : (
               filteredClients.map((c) => (
                <tr key={c.id} className="hover:bg-accent/5 transition-colors group">
                  <td className="px-6 py-4">
                    <div className="text-foreground font-semibold">{c.name}</div>
                    <div className="text-muted-foreground text-xs mt-1">{c.industry || 'General Industry'} • {c.city || 'No Location'}</div>
                  </td>
                  <td className="px-6 py-4">
                    {c.assigned_staff ? (
                      <div>
                        <div className="text-foreground font-semibold">{c.assigned_staff.name}</div>
                        <div className="text-muted-foreground text-xs mt-1">{c.assigned_staff.designation || 'Safety Officer'}</div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground/60 italic">Unassigned</span>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-foreground/80">{c.email || 'No email provided'}</div>
                    <div className="text-muted-foreground text-xs mt-1">{c.phone || 'No phone provided'}</div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-muted-foreground uppercase tracking-widest text-xs font-mono">{c.gst_number || '--'}</div>
                  </td>
                  <td className="px-6 py-4 min-w-[200px]">
                    {(() => {
                      const { done, pending, total, percentage } = getClientWorkStats(c);
                      if (total === 0) {
                        return (
                          <div className="text-muted-foreground/60 text-xs italic flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/30"></span>
                            No Active Work
                          </div>
                        );
                      }
                      return (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs font-bold text-foreground">
                            <span>{percentage}% Complete</span>
                            <span className="text-muted-foreground font-mono">{done}/{total} Done</span>
                          </div>
                          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                            <div 
                              className="h-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-all duration-500" 
                              style={{ width: `${percentage}%` }}
                            />
                          </div>
                          <div className="text-[10px] text-muted-foreground/80 font-medium">
                            {done} completed • {pending} pending
                          </div>
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-6 py-4">
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20 shadow-lg shadow-emerald-500/10">
                      {c.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    {canManageClients && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setEditingClient(c);
                          setEditFormData({
                            name: c.name || "",
                            email: c.email || "",
                            phone: c.phone || "",
                            gst_number: c.gst_number || "",
                            pan_number: c.pan_number || "",
                            industry: c.industry || "",
                            city: c.city || "",
                            state: (c as any).state || "",
                            billing_address: (c as any).billing_address || "",
                            assigned_staff_id: c.assigned_staff?.id || "",
                            contacts: (c as any).contacts && (c as any).contacts.length > 0
                              ? (c as any).contacts.map((contact: any) => ({
                                  name: contact.name || "",
                                  designation: contact.designation || "",
                                  email: contact.email || "",
                                  phone: contact.phone || "",
                                  is_primary: !!contact.is_primary,
                                }))
                              : [{ name: '', designation: '', email: '', phone: '', is_primary: true }],
                            addresses: (c as any).addresses && (c as any).addresses.length > 0
                              ? (c as any).addresses.map((addr: any) => ({
                                  label: addr.label || "",
                                  address_line: addr.address_line || "",
                                  city: addr.city || "",
                                  state: addr.state || "",
                                  country: addr.country || "India",
                                  pincode: addr.pincode || "",
                                  is_primary: !!addr.is_primary,
                                }))
                              : [{
                                  label: 'Head Office',
                                  address_line: (c as any).billing_address || "",
                                  city: c.city || "",
                                  state: (c as any).state || "",
                                  country: (c as any).country || "India",
                                  pincode: (c as any).pincode || "",
                                  is_primary: true,
                                }]
                          });
                          setEditActiveTab("basic");
                          setEditOpen(true);
                        }}
                        className="inline-flex items-center justify-center rounded-md px-3 py-2 text-sm font-medium text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 mr-2 transition-all"
                      >
                        Edit
                      </Button>
                    )}
                    <Link
                      href={`/dashboard/clients/${c.id}`}
                      className="inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium text-primary hover:text-primary/80 hover:bg-primary/10 transition-all"
                    >
                      View Details
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>

  );
}
