"use client";

import { useEffect, useState } from "react";
import { useAuthStore } from "@/store/auth";
import { API_BASE_URL } from "@/lib/config";
import { Button } from "@/components/ui/button";
import { 
  Users, 
  UserPlus, 
  Search, 
  Filter, 
  Mail, 
  Phone, 
  Building2, 
  Briefcase, 
  Calendar,
  MoreVertical,
  CheckCircle2,
  XCircle,
  BadgeCheck,
  IdCard,
  CreditCard,
  MapPin,
  AlertCircle,
  TrendingUp,
  Clock,
  ExternalLink,
  History,
  Award,
  Pencil,
  Trash2,
  UserX,
  ShieldCheck,
  FolderLock,
  ClipboardCheck,
  Target,
  Banknote,
  Check
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SalaryStructureEditor, SalaryComponentDraft } from "@/components/hr/SalaryStructureEditor";

interface Employee {
  id: string;
  name: string;
  email: string;
  phone?: string;
  designation?: string;
  department?: string;
  employee_id?: string;
  is_active: boolean;
  is_on_hold: boolean;
  base_salary?: any;
  leave_balance: number;
  pf_applicable?: boolean;
  pf_number?: string;
  pf_contribution_type?: string;
  pf_contribution_value?: any;
  esi_applicable?: boolean;
  esi_number?: string;
  esi_contribution_type?: string;
  esi_contribution_value?: any;
  grade?: string;
  bank_name?: string;
  bank_account_number?: string;
  uan_number?: string;
  role?: { id?: string; name?: string };
  salary_components?: SalaryComponentDraft[];
}

const PERMISSION_SECTIONS = [
  {
    title: "Compliance & Digital Vault",
    description: "Allows this worker to access certificates, download, edit, or upload documents in the Digital Vault without changing role",
    icon: FolderLock,
    color: "from-blue-500/20 to-indigo-500/20 text-blue-600 dark:text-blue-400 border-blue-500/30",
    permissions: [
      { id: "READ_DOCUMENT", label: "View Digital Vault & Certificates", desc: "Access the Digital Vault page and preview certificates" },
      { id: "UPDATE_DOCUMENT", label: "Edit Generated Certificates", desc: "Modify certificate details and reissue from Vault" },
      { id: "CREATE_DOCUMENT", label: "Upload New Documents", desc: "Upload PDFs and clearance documents to Vault" },
      { id: "DELETE_DOCUMENT", label: "Delete / Revoke Documents", desc: "Delete documents from client repositories" },
    ]
  },
  {
    title: "Operations & Inspections",
    description: "Manage projects, work orders, and overall site inspections",
    icon: ClipboardCheck,
    color: "from-emerald-500/20 to-teal-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    permissions: [
      { id: "VIEW_INSPECTIONS", label: "View Site Inspections", desc: "Browse all scheduled and completed client visits" },
      { id: "MANAGE_INSPECTIONS", label: "Schedule & Manage Inspections", desc: "Schedule visits, assign staff, and issue certificates" },
      { id: "VIEW_PROJECTS", label: "View Projects & Work Orders", desc: "Access Operations hub and project stages" },
      { id: "MANAGE_PROJECTS", label: "Manage Projects", desc: "Create, stage, and advance projects" },
      { id: "VIEW_FIELD_TASKS", label: "Field Tasks Board", desc: "View field task board assignments" },
    ]
  },
  {
    title: "Sales & Client Management",
    description: "Create proposals, view leads, and manage client accounts",
    icon: Target,
    color: "from-amber-500/20 to-orange-500/20 text-amber-600 dark:text-amber-400 border-amber-500/30",
    permissions: [
      { id: "VIEW_QUOTATIONS", label: "View Quotations Hub", desc: "Access quote proposals and estimation ledger" },
      { id: "MANAGE_QUOTATIONS", label: "Create & Issue Quotations", desc: "Draft quotes, generate PDFs, and send to clients" },
      { id: "VIEW_CLIENTS", label: "View Client Directory", desc: "Access client details, contacts, and assets" },
      { id: "MANAGE_CLIENTS", label: "Create & Edit Clients", desc: "Add new organizations and modify records" },
      { id: "VIEW_LEADS", label: "View Sales Pipeline", desc: "Access pipeline stages and prospective leads" },
      { id: "MANAGE_LEADS", label: "Manage Sales Leads", desc: "Create, advance, and convert leads" },
    ]
  },
  {
    title: "Finance & Billing",
    description: "View financial reports and manage invoices",
    icon: Banknote,
    color: "from-purple-500/20 to-pink-500/20 text-purple-600 dark:text-purple-400 border-purple-500/30",
    permissions: [
      { id: "VIEW_INVOICES", label: "View Invoices & Billing", desc: "Access finance dashboard and payment tracking" },
      { id: "MANAGE_INVOICES", label: "Create & Send Invoices", desc: "Generate invoices and dispatch to clients" },
      { id: "MANAGE_PAYMENTS", label: "Record Payments", desc: "Log offline / NEFT payments and receipts" },
    ]
  },
  {
    title: "Dashboard, HR & Administration",
    description: "Control access to overview analytics, staff directory, payroll, and system configuration",
    icon: Users,
    color: "from-slate-500/20 to-zinc-500/20 text-slate-700 dark:text-slate-300 border-slate-500/30",
    permissions: [
      { id: "VIEW_DASHBOARD", label: "View Overview Dashboard", desc: "Access the main KPI overview and summary cards" },
      { id: "VIEW_STAFF", label: "View Staff Directory", desc: "Browse employee profiles and organizational roles" },
      { id: "MANAGE_STAFF", label: "Manage Staff & Profiles", desc: "Add, edit, onboard, or manage employee records" },
      { id: "VIEW_PAYROLL", label: "View Payroll Hub", desc: "Access employee salary structures and payroll runs" },
      { id: "MANAGE_PAYROLL", label: "Manage Payroll", desc: "Process monthly payroll and generate payslips" },
      { id: "MANAGE_ROLES", label: "Manage Roles & Permissions", desc: "Configure RBAC roles and role permission matrices" },
      { id: "MANAGE_SYSTEM_SETTINGS", label: "Manage System Settings", desc: "Access inventory, asset registry, and system settings" },
    ]
  },
];

export default function EmployeesPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [openEditDialog, setOpenEditDialog] = useState(false);
  const [openBasicEditDialog, setOpenBasicEditDialog] = useState(false);
  const [profileTab, setProfileTab] = useState<"overview" | "history">("overview");
  const [openPromoteDialog, setOpenPromoteDialog] = useState(false);
  const [openPermissionsDialog, setOpenPermissionsDialog] = useState(false);
  const [selectedPermEmployee, setSelectedPermEmployee] = useState<Employee | null>(null);
  const [rolePerms, setRolePerms] = useState<string[]>([]);
  const [allowPerms, setAllowPerms] = useState<string[]>([]);
  const [denyPerms, setDenyPerms] = useState<string[]>([]);
  const [employeeRoleNames, setEmployeeRoleNames] = useState<string[]>([]);
  const [loadingPerms, setLoadingPerms] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);
  const [promoteForm, setPromoteForm] = useState({
    amount: "",
    designation: "",
    effective_date: new Date().toISOString().split('T')[0],
    reason: "Annual Appraisal"
  });
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [openOnboard, setOpenOnboard] = useState(false);
  const [openProfile, setOpenProfile] = useState(false);
  const [profileData, setProfileData] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [onboardSalaryComponents, setOnboardSalaryComponents] = useState<SalaryComponentDraft[]>([]);
  const [openSalaryModal, setOpenSalaryModal] = useState(false);
  const [salaryModalEmployee, setSalaryModalEmployee] = useState<Employee | null>(null);
  const [liveSalaryComponents, setLiveSalaryComponents] = useState<SalaryComponentDraft[]>([]);
  const [loadingSalaryComponents, setLoadingSalaryComponents] = useState(false);
  
  const token = useAuthStore((state) => state.token);

  const [basicEditForm, setBasicEditForm] = useState({
    name: "",
    email: "",
    phone: "",
  });

  const [onboardForm, setOnboardForm] = useState({
    name: "",
    email: "",
    role_id: "",
    designation: "",
    department: "",
    phone: "",
    password_hash: "",
    base_salary: "",
    pan_number: "",
    aadhar_number: "",
    address: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    pf_applicable: false,
    pf_number: "",
    pf_contribution_type: "PERCENTAGE",
    pf_contribution_value: "",
    esi_applicable: false,
    esi_number: "",
    esi_contribution_type: "PERCENTAGE",
    esi_contribution_value: "",
    grade: "",
    bank_name: "",
    bank_account_number: "",
    uan_number: "",
    join_date: new Date().toISOString().split('T')[0]
  });

  const [editForm, setEditForm] = useState({
    designation: "",
    department: "",
    employee_id: "",
    phone: "",
    base_salary: "",
    pan_number: "",
    aadhar_number: "",
    address: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    pf_applicable: false,
    pf_number: "",
    pf_contribution_type: "PERCENTAGE",
    pf_contribution_value: "",
    esi_applicable: false,
    esi_number: "",
    esi_contribution_type: "PERCENTAGE",
    esi_contribution_value: "",
    grade: "",
    bank_name: "",
    bank_account_number: "",
    uan_number: "",
  });

  useEffect(() => {
    fetchEmployees();
    fetchRoles();
  }, [token]);

  const fetchRoles = async () => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/rbac/roles`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (Array.isArray(data)) setRoles(data);
    } catch (e) {
      console.error("Roles fetch error:", e);
    }
  };

  const fetchEmployees = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/users`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (Array.isArray(data)) setEmployees(data);
    } catch (e) {
      console.error("Employee fetch error:", e);
    } finally {
      setLoading(false);
    }
  };

  const fetchProfile = async (userId: string) => {
    try {
      const [userRes, hrRes] = await Promise.all([
        fetch(`${API_BASE_URL}/users/${userId}/profile`, {
          headers: { Authorization: `Bearer ${token}` }
        }),
        fetch(`${API_BASE_URL}/hr/employee/${userId}/profile`, {
          headers: { Authorization: `Bearer ${token}` }
        })
      ]);

      const userData = await userRes.json();
      const hrData = await hrRes.json();
      
      setProfileData({ ...userData, ...hrData });
      setProfileTab("overview");
      setOpenProfile(true);
    } catch (e) {
      console.error("Profile fetch error:", e);
    }
  };

  const handlePromote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData || !token) return;

    try {
      const res = await fetch(`${API_BASE_URL}/hr/employee/${profileData.id}/promote`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          amount: Number(promoteForm.amount),
          designation: promoteForm.designation,
          effective_date: promoteForm.effective_date,
          reason: promoteForm.reason
        })
      });

      if (res.ok) {
        setOpenPromoteDialog(false);
        fetchProfile(profileData.id);
        fetchEmployees();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleOnboardStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSubmitting(true);

    try {
      const payload: any = { ...onboardForm };
      if (onboardSalaryComponents.length > 0) {
        payload.salary_components = onboardSalaryComponents.map((c, idx) => ({
          name: c.name,
          component_type: c.component_type,
          amount: Number(c.amount || 0),
          is_active: c.is_active,
          effective_date: c.effective_date || null,
          sort_order: idx,
        }));
      }
      const res = await fetch(`${API_BASE_URL}/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        setOpenOnboard(false);
        setOnboardSalaryComponents([]);
        setOnboardForm({
          name: "", email: "", role_id: "", designation: "", department: "", phone: "", password_hash: "",
          base_salary: "", pan_number: "", aadhar_number: "", address: "",
          emergency_contact_name: "", emergency_contact_phone: "",
          pf_applicable: false,
          pf_number: "",
          pf_contribution_type: "PERCENTAGE",
          pf_contribution_value: "",
          esi_applicable: false,
          esi_number: "",
          esi_contribution_type: "PERCENTAGE",
          esi_contribution_value: "",
          grade: "",
          bank_name: "",
          bank_account_number: "",
          uan_number: "",
          join_date: new Date().toISOString().split('T')[0]
        });
        toast.success("Employee enrolled successfully!");
        fetchEmployees();
      } else {
        const err = await res.json();
        toast.error(err.message || "Failed to onboard staff");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedEmployee) return;
    setSubmitting(true);

    try {
      const res = await fetch(`${API_BASE_URL}/users/${selectedEmployee.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(editForm)
      });

      if (res.ok) {
        setOpenEditDialog(false);
        fetchEmployees();
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (emp: any) => {
    setSelectedEmployee(emp);
    setEditForm({
      designation: emp.designation || "",
      department: emp.department || "",
      employee_id: emp.employee_id || "",
      phone: emp.phone || "",
      base_salary: emp.base_salary?.toString() || "",
      pan_number: emp.pan_number || "",
      aadhar_number: emp.aadhar_number || "",
      address: emp.address || "",
      emergency_contact_name: emp.emergency_contact_name || "",
      emergency_contact_phone: emp.emergency_contact_phone || "",
      pf_applicable: emp.pf_applicable || false,
      pf_number: emp.pf_number || "",
      pf_contribution_type: emp.pf_contribution_type || "PERCENTAGE",
      pf_contribution_value: emp.pf_contribution_value?.toString() || "",
      esi_applicable: emp.esi_applicable || false,
      esi_number: emp.esi_number || "",
      esi_contribution_type: emp.esi_contribution_type || "PERCENTAGE",
      esi_contribution_value: emp.esi_contribution_value?.toString() || "",
      grade: emp.grade || "",
      bank_name: emp.bank_name || "",
      bank_account_number: emp.bank_account_number || "",
      uan_number: emp.uan_number || "",
    });
    setOpenEditDialog(true);
  };

  const openSalaryStructure = async (emp: Employee) => {
    if (!token) return;
    setSalaryModalEmployee(emp);
    setOpenSalaryModal(true);
    setLoadingSalaryComponents(true);
    try {
      const res = await fetch(`${API_BASE_URL}/hr/employee/${emp.id}/salary-components`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setLiveSalaryComponents(Array.isArray(data.components) ? data.components : []);
      } else {
        setLiveSalaryComponents([]);
      }
    } catch {
      setLiveSalaryComponents([]);
    } finally {
      setLoadingSalaryComponents(false);
    }
  };

  const handleLiveAddComponent = async (item: SalaryComponentDraft) => {
    if (!token || !salaryModalEmployee) return;
    const res = await fetch(`${API_BASE_URL}/hr/employee/${salaryModalEmployee.id}/salary-components`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: item.name,
        component_type: item.component_type,
        amount: item.amount,
        is_active: item.is_active,
        effective_date: item.effective_date || null,
      }),
    });
    if (res.ok) {
      toast.success(`Added ${item.name}`);
      await openSalaryStructure(salaryModalEmployee);
      fetchEmployees();
    } else {
      const err = await res.json().catch(() => ({}));
      toast.error(err.message || "Failed to add component");
    }
  };

  const handleLiveUpdateComponent = async (id: string, item: Partial<SalaryComponentDraft>) => {
    if (!token || !salaryModalEmployee) return;
    const res = await fetch(`${API_BASE_URL}/hr/salary-components/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: item.name,
        component_type: item.component_type,
        amount: item.amount,
        is_active: item.is_active,
        effective_date: item.effective_date,
      }),
    });
    if (res.ok) {
      toast.success("Salary component updated");
      await openSalaryStructure(salaryModalEmployee);
      fetchEmployees();
    } else {
      const err = await res.json().catch(() => ({}));
      toast.error(err.message || "Failed to update component");
    }
  };

  const handleLiveDeleteComponent = async (id: string) => {
    if (!token || !salaryModalEmployee) return;
    const res = await fetch(`${API_BASE_URL}/hr/salary-components/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      toast.success(data.message || "Component deleted");
      await openSalaryStructure(salaryModalEmployee);
      fetchEmployees();
    } else {
      toast.error(data.message || "Failed to delete component");
    }
  };

  const openBasicEdit = (emp: any) => {
    setSelectedEmployee(emp);
    setBasicEditForm({
      name: emp.name || "",
      email: emp.email || "",
      phone: emp.phone || "",
    });
    setOpenBasicEditDialog(true);
  };

  const handleBasicUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedEmployee) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/users/${selectedEmployee.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(basicEditForm)
      });
      if (res.ok) {
        setOpenBasicEditDialog(false);
        fetchEmployees();
      } else {
        const err = await res.json();
        alert(err.message || "Failed to update employee");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeactivateEmployee = async (emp: Employee) => {
    if (!token) return;
    const action = emp.is_active ? 'deactivate' : 'reactivate';
    if (!confirm(`Are you sure you want to ${action} ${emp.name}?`)) return;
    try {
      const res = await fetch(`${API_BASE_URL}/users/${emp.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ is_active: !emp.is_active })
      });
      if (res.ok) fetchEmployees();
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleOnHold = async (emp: Employee) => {
    if (!token) return;
    const action = emp.is_on_hold ? 'resume duty for' : 'put on hold';
    if (!confirm(`Are you sure you want to ${action} ${emp.name}?`)) return;
    try {
      const res = await fetch(`${API_BASE_URL}/users/${emp.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ is_on_hold: !emp.is_on_hold })
      });
      if (res.ok) fetchEmployees();
    } catch (err) {
      console.error(err);
    }
  };

  const openIndividualPermissions = async (emp: Employee) => {
    setSelectedPermEmployee(emp);
    setLoadingPerms(true);
    setOpenPermissionsDialog(true);
    const fallbackRoles = emp?.role?.name ? [emp.role.name] : [];
    setEmployeeRoleNames(fallbackRoles);
    try {
      const res = await fetch(`${API_BASE_URL}/users/${emp.id}/custom-permissions`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setRolePerms(Array.isArray(data.rolePermissions) ? data.rolePermissions : []);
        setAllowPerms(Array.isArray(data.allowPermissions) ? data.allowPermissions : (Array.isArray(data.permissions) ? data.permissions : []));
        setDenyPerms(Array.isArray(data.denyPermissions) ? data.denyPermissions : []);
        if (Array.isArray(data.roleNames) && data.roleNames.length > 0) {
          setEmployeeRoleNames(data.roleNames);
        }
      } else {
        setRolePerms([]);
        setAllowPerms([]);
        setDenyPerms([]);
      }
    } catch {
      setRolePerms([]);
      setAllowPerms([]);
      setDenyPerms([]);
    } finally {
      setLoadingPerms(false);
    }
  };

  const isPermEffectivelyAllowed = (permId: string) =>
    !denyPerms.includes(permId) && (rolePerms.includes(permId) || allowPerms.includes(permId));

  const handleTogglePerm = (permId: string) => {
    const isInherited = rolePerms.includes(permId);
    const isDenied = denyPerms.includes(permId);
    const isExplicitAllow = allowPerms.includes(permId);

    if (isInherited) {
      if (isDenied) {
        // Removing deny override restores inherited role permission
        setDenyPerms(prev => prev.filter(p => p !== permId));
        setAllowPerms(prev => prev.filter(p => p !== permId));
      } else {
        // Explicitly deny an inherited role permission
        setDenyPerms(prev => Array.from(new Set([...prev, permId])));
        setAllowPerms(prev => prev.filter(p => p !== permId));
      }
    } else {
      if (isExplicitAllow && !isDenied) {
        // Removing individual allow restores default non-allowed state
        setAllowPerms(prev => prev.filter(p => p !== permId));
      } else {
        // Grant individual allow override
        setDenyPerms(prev => prev.filter(p => p !== permId));
        setAllowPerms(prev => Array.from(new Set([...prev, permId])));
      }
    }
  };

  const handleToggleSection = (sectionPermIds: string[]) => {
    const allEffective = sectionPermIds.every(id => isPermEffectivelyAllowed(id));
    if (allEffective) {
      // Revoke section: drop individual allows; deny any role-inherited items in section
      setAllowPerms(prev => prev.filter(id => !sectionPermIds.includes(id)));
      const inheritedInSection = sectionPermIds.filter(id => rolePerms.includes(id));
      setDenyPerms(prev => Array.from(new Set([...prev, ...inheritedInSection])));
    } else {
      // Grant section: remove any denies; add allows only for non-inherited items
      setDenyPerms(prev => prev.filter(id => !sectionPermIds.includes(id)));
      const extraToAllow = sectionPermIds.filter(id => !rolePerms.includes(id));
      setAllowPerms(prev => Array.from(new Set([...prev, ...extraToAllow])));
    }
  };

  const handleResetToRoleDefaults = () => {
    setAllowPerms([]);
    setDenyPerms([]);
  };

  const handleSaveIndividualPermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedPermEmployee) return;
    setSavingPerms(true);
    try {
      const res = await fetch(`${API_BASE_URL}/users/${selectedPermEmployee.id}/custom-permissions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ allowPermissions: allowPerms, denyPermissions: denyPerms })
      });
      if (res.ok) {
        const updated = await res.json().catch(() => null);
        if (updated) {
          if (Array.isArray(updated.rolePermissions)) setRolePerms(updated.rolePermissions);
          if (Array.isArray(updated.allowPermissions)) setAllowPerms(updated.allowPermissions);
          if (Array.isArray(updated.denyPermissions)) setDenyPerms(updated.denyPermissions);
          const authState = useAuthStore.getState();
          if (authState.user && authState.token && authState.user.id === selectedPermEmployee.id) {
            authState.setAuth(authState.token, {
              ...authState.user,
              role_permissions: updated.rolePermissions || authState.user.role_permissions,
              custom_permissions: updated.allowPermissions || [],
              denied_permissions: updated.denyPermissions || [],
            });
          }
        }
        toast.success(`Access permissions updated successfully for ${selectedPermEmployee.name}`);
        setOpenPermissionsDialog(false);
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.message || "Failed to update custom permissions");
      }
    } catch {
      toast.error("Error saving permissions");
    } finally {
      setSavingPerms(false);
    }
  };

  const filteredEmployees = employees.filter((emp) => {
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();
    return (
      (emp.name && emp.name.toLowerCase().includes(query)) ||
      (emp.employee_id && emp.employee_id.toLowerCase().includes(query)) ||
      (emp.designation && emp.designation.toLowerCase().includes(query)) ||
      (emp.department && emp.department.toLowerCase().includes(query))
    );
  });

  return (
    <div className="space-y-8 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-4xl font-extrabold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-emerald-600 via-teal-500 to-blue-600">
            Professional Workforce
          </h1>
          <p className="text-muted-foreground font-medium italic">Advanced HR, Payroll, and Performance Directory.</p>
        </div>

        <div className="flex items-center gap-3">
          <Dialog open={openOnboard} onOpenChange={setOpenOnboard}>
            <DialogTrigger className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-xl shadow-emerald-500/20 px-6 h-12 transition-all active:scale-95 border-0 rounded-2xl flex items-center justify-center outline-none">
                <UserPlus className="w-5 h-5 mr-2" /> Onboard New Staff
            </DialogTrigger>
            <DialogContent className="sm:max-w-[700px] bg-card border-border text-foreground max-h-[90vh] overflow-y-auto scrollbar-hide rounded-3xl p-8">
              <DialogHeader>
                <DialogTitle className="text-3xl font-black flex items-center gap-3">
                  <BadgeCheck className="w-8 h-8 text-emerald-600" /> Professional Onboarding
                </DialogTitle>
                <DialogDescription className="text-muted-foreground font-medium">
                  ID will be auto-generated as <span className="text-emerald-500 font-bold font-mono">GSS/EMP/{new Date().getFullYear()}/XXX</span>
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleOnboardStaff} className="space-y-6 mt-6">
                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Full Name *</Label>
                    <Input value={onboardForm.name} onChange={(e) => setOnboardForm({...onboardForm, name: e.target.value})} required className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="e.g. Rahul Sharma" />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Email Address *</Label>
                    <Input type="email" value={onboardForm.email} onChange={(e) => setOnboardForm({...onboardForm, email: e.target.value})} required className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="rahul@globalsafety.com" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Role & Designation *</Label>
                    <select 
                      value={onboardForm.role_id} 
                      onChange={(e) => {
                        const selectedRole = roles.find(r => r.id === e.target.value);
                        const roleName = selectedRole ? selectedRole.name : "";
                        const isClient = roleName === "CLIENT" || roleName === "CLIENTS";
                        setOnboardForm({
                          ...onboardForm, 
                          role_id: e.target.value,
                          designation: selectedRole ? selectedRole.name.replace(/_/g, ' ') : "",
                          department: isClient ? "" : onboardForm.department,
                          base_salary: isClient ? "" : onboardForm.base_salary
                        });
                      }} 
                      required
                      className={cn(
                        "w-full h-12 px-4 bg-background/50 border border-border rounded-xl focus:ring-emerald-500 focus:outline-none appearance-none",
                        onboardForm.role_id ? "text-foreground" : "text-muted-foreground/50"
                      )}
                    >
                      <option value="" disabled>Select Role</option>
                      {roles.map(r => (
                        <option key={r.id} value={r.id} className="text-foreground">{r.name.replace(/_/g, ' ')}</option>
                      ))}
                    </select>
                  </div>
                  {(() => {
                    const selectedRole = roles.find(r => r.id === onboardForm.role_id);
                    const isClient = selectedRole && (selectedRole.name === "CLIENT" || selectedRole.name === "CLIENTS");
                    if (isClient) return null;
                    return (
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Department *</Label>
                        <select 
                          value={onboardForm.department} 
                          onChange={(e) => setOnboardForm({...onboardForm, department: e.target.value})} 
                          required
                          className={cn(
                            "w-full h-12 px-4 bg-background/50 border border-border rounded-xl focus:ring-emerald-500 focus:outline-none appearance-none",
                            onboardForm.department ? "text-foreground" : "text-muted-foreground/50"
                          )}
                        >
                          <option value="" disabled>Select Department</option>
                          <option value="Human Resources" className="text-foreground">Human Resources</option>
                          <option value="Sales & CRM" className="text-foreground">Sales & CRM</option>
                          <option value="Engineering & Field Operations" className="text-foreground">Engineering & Field Operations</option>
                          <option value="Administration" className="text-foreground">Administration</option>
                          <option value="Finance" className="text-foreground">Finance</option>
                        </select>
                      </div>
                    );
                  })()}
                </div>

                {(() => {
                  const selectedRole = roles.find(r => r.id === onboardForm.role_id);
                  const isClient = selectedRole && (selectedRole.name === "CLIENT" || selectedRole.name === "CLIENTS");
                  if (isClient) {
                    return (
                      <div className="grid grid-cols-1 gap-6">
                        <div className="space-y-2">
                          <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Contact Number</Label>
                          <Input value={onboardForm.phone} onChange={(e) => setOnboardForm({...onboardForm, phone: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="+91 98765 43210" />
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="grid grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">
                          Monthly Base Salary (₹) {onboardSalaryComponents.length === 0 ? "*" : "(Auto from structure)"}
                        </Label>
                        <Input
                          type="number"
                          required={onboardSalaryComponents.length === 0}
                          value={onboardForm.base_salary}
                          onChange={(e) => setOnboardForm({...onboardForm, base_salary: e.target.value})}
                          className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500 font-mono"
                          placeholder={
                            onboardSalaryComponents.length > 0
                              ? String(
                                  onboardSalaryComponents
                                    .filter((c) => c.component_type === "EARNING" && c.is_active)
                                    .reduce((s, c) => s + Number(c.amount || 0), 0)
                                )
                              : "45000"
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Contact Number</Label>
                        <Input value={onboardForm.phone} onChange={(e) => setOnboardForm({...onboardForm, phone: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="+91 98765 43210" />
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">PAN Number</Label>
                    <Input value={onboardForm.pan_number} onChange={(e) => setOnboardForm({...onboardForm, pan_number: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500 uppercase" placeholder="ABCDE1234F" />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Aadhar Number</Label>
                    <Input value={onboardForm.aadhar_number} onChange={(e) => setOnboardForm({...onboardForm, aadhar_number: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="1234 5678 9012" />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Permanent Address</Label>
                  <textarea value={onboardForm.address} onChange={(e) => setOnboardForm({...onboardForm, address: e.target.value})} className="w-full bg-background/50 border border-border rounded-xl p-4 text-sm text-foreground placeholder:text-muted-foreground/45 min-h-[100px] focus:ring-emerald-500 focus:outline-none" placeholder="Full residential address..." />
                </div>

                <div className="border-t border-border/50 pt-6 space-y-4">
                  <h4 className="text-sm font-black uppercase tracking-wider text-emerald-600">PF Configuration</h4>
                  <div className="grid grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold uppercase tracking-widest opacity-70">PF Applicable *</Label>
                      <select
                        value={onboardForm.pf_applicable ? "true" : "false"}
                        onChange={(e) => setOnboardForm({ ...onboardForm, pf_applicable: e.target.value === "true" })}
                        required
                        className="w-full h-12 px-4 bg-background/50 border border-border rounded-xl focus:ring-emerald-500 focus:outline-none appearance-none"
                      >
                        <option value="false">No</option>
                        <option value="true">Yes</option>
                      </select>
                    </div>
                    {onboardForm.pf_applicable && (
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">PF Number *</Label>
                        <Input
                          required
                          value={onboardForm.pf_number}
                          onChange={(e) => setOnboardForm({ ...onboardForm, pf_number: e.target.value })}
                          className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500"
                          placeholder="PF Number"
                        />
                      </div>
                    )}
                  </div>
                  {onboardForm.pf_applicable && (
                    <div className="grid grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">PF Contribution Type *</Label>
                        <select
                          value={onboardForm.pf_contribution_type}
                          onChange={(e) => setOnboardForm({ ...onboardForm, pf_contribution_type: e.target.value })}
                          required
                          className="w-full h-12 px-4 bg-background/50 border border-border rounded-xl focus:ring-emerald-500 focus:outline-none appearance-none"
                        >
                          <option value="PERCENTAGE">Percentage (%)</option>
                          <option value="FIXED">Fixed Amount (₹)</option>
                        </select>
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">
                          PF Contribution Value ({onboardForm.pf_contribution_type === 'PERCENTAGE' ? '%' : '₹'}) *
                        </Label>
                        <Input
                          type="number"
                          step="0.01"
                          required
                          value={onboardForm.pf_contribution_value}
                          onChange={(e) => setOnboardForm({ ...onboardForm, pf_contribution_value: e.target.value })}
                          className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500 font-mono"
                          placeholder={onboardForm.pf_contribution_type === 'PERCENTAGE' ? '12' : '1800'}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="border-t border-border/50 pt-6 space-y-4">
                  <h4 className="text-sm font-black uppercase tracking-wider text-emerald-600">ESI Configuration</h4>
                  <div className="grid grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold uppercase tracking-widest opacity-70">ESI Applicable *</Label>
                      <select
                        value={onboardForm.esi_applicable ? "true" : "false"}
                        onChange={(e) => setOnboardForm({ ...onboardForm, esi_applicable: e.target.value === "true" })}
                        required
                        className="w-full h-12 px-4 bg-background/50 border border-border rounded-xl focus:ring-emerald-500 focus:outline-none appearance-none"
                      >
                        <option value="false">No</option>
                        <option value="true">Yes</option>
                      </select>
                    </div>
                    {onboardForm.esi_applicable && (
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">ESI Number *</Label>
                        <Input
                          required
                          value={onboardForm.esi_number}
                          onChange={(e) => setOnboardForm({ ...onboardForm, esi_number: e.target.value })}
                          className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500"
                          placeholder="ESI Number"
                        />
                      </div>
                    )}
                  </div>
                  {onboardForm.esi_applicable && (
                    <div className="grid grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">ESI Contribution Type *</Label>
                        <select
                          value={onboardForm.esi_contribution_type}
                          onChange={(e) => setOnboardForm({ ...onboardForm, esi_contribution_type: e.target.value })}
                          required
                          className="w-full h-12 px-4 bg-background/50 border border-border rounded-xl focus:ring-emerald-500 focus:outline-none appearance-none"
                        >
                          <option value="PERCENTAGE">Percentage (%)</option>
                          <option value="FIXED">Fixed Amount (₹)</option>
                        </select>
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-widest opacity-70">
                          ESI Contribution Value ({onboardForm.esi_contribution_type === 'PERCENTAGE' ? '%' : '₹'}) *
                        </Label>
                        <Input
                          type="number"
                          step="0.01"
                          required
                          value={onboardForm.esi_contribution_value}
                          onChange={(e) => setOnboardForm({ ...onboardForm, esi_contribution_value: e.target.value })}
                          className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500 font-mono"
                          placeholder={onboardForm.esi_contribution_type === 'PERCENTAGE' ? '0.75' : '300'}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {(() => {
                  const selectedRole = roles.find(r => r.id === onboardForm.role_id);
                  const isClient = selectedRole && (selectedRole.name === "CLIENT" || selectedRole.name === "CLIENTS");
                  if (isClient) return null;
                  return (
                    <>
                      <div className="border-t border-border/50 pt-6 space-y-4">
                        <h4 className="text-sm font-black uppercase tracking-wider text-emerald-600">Banking & Payroll Identifiers</h4>
                        <div className="grid grid-cols-2 gap-6">
                          <div className="space-y-2">
                            <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Grade</Label>
                            <Input value={onboardForm.grade} onChange={(e) => setOnboardForm({...onboardForm, grade: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="e.g. G2 / L4" />
                          </div>
                          <div className="space-y-2">
                            <Label className="text-xs font-bold uppercase tracking-widest opacity-70">UAN Number</Label>
                            <Input value={onboardForm.uan_number} onChange={(e) => setOnboardForm({...onboardForm, uan_number: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500 font-mono" placeholder="100123456789" />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-6">
                          <div className="space-y-2">
                            <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Bank Name</Label>
                            <Input value={onboardForm.bank_name} onChange={(e) => setOnboardForm({...onboardForm, bank_name: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="e.g. HDFC Bank" />
                          </div>
                          <div className="space-y-2">
                            <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Bank Account Number</Label>
                            <Input value={onboardForm.bank_account_number} onChange={(e) => setOnboardForm({...onboardForm, bank_account_number: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500 font-mono" placeholder="Account number" />
                          </div>
                        </div>
                      </div>

                      <div className="border-t border-border/50 pt-6 space-y-3">
                        <h4 className="text-sm font-black uppercase tracking-wider text-emerald-600">Salary Structure</h4>
                        <SalaryStructureEditor
                          mode="draft"
                          components={onboardSalaryComponents}
                          onDraftChange={setOnboardSalaryComponents}
                        />
                      </div>
                    </>
                  );
                })()}

                <div className="grid grid-cols-2 gap-6 border-t border-border/50 pt-6">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Emergency Contact</Label>
                    <Input value={onboardForm.emergency_contact_name} onChange={(e) => setOnboardForm({...onboardForm, emergency_contact_name: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="Name" />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Emergency Phone</Label>
                    <Input value={onboardForm.emergency_contact_phone} onChange={(e) => setOnboardForm({...onboardForm, emergency_contact_phone: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" placeholder="Phone" />
                  </div>
                </div>

                <div className="space-y-2 border-t border-border/50 pt-6">
                  <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Initial Password *</Label>
                  <Input type="password" required value={onboardForm.password_hash} onChange={(e) => setOnboardForm({...onboardForm, password_hash: e.target.value})} className="h-12 bg-background/50 border-border rounded-xl focus:ring-emerald-500" />
                </div>

                <DialogFooter className="pt-6">
                  <Button type="submit" disabled={submitting} className="w-full h-14 bg-emerald-600 hover:bg-emerald-500 text-lg font-black rounded-2xl shadow-xl shadow-emerald-500/20">
                    {submitting ? "Processing Enrolment..." : "Complete Staff Enrolment"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Grid of Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        {[
          { label: "Active Professionals", value: employees.length, icon: Users, color: "text-blue-500", bg: "bg-blue-500/10" },
          { label: "Payroll Commitment", value: `₹${(employees.reduce((acc, e) => acc + Number(e.base_salary || 0), 0) / 1000).toFixed(1)}K`, icon: CreditCard, color: "text-purple-500", bg: "bg-purple-500/10" },
          { label: "Field Readiness", value: employees.filter(e => e.designation?.toLowerCase().includes('engineer')).length, icon: Briefcase, color: "text-amber-500", bg: "bg-amber-500/10" },
          { label: "Leave Requests", value: "0", icon: Clock, color: "text-rose-500", bg: "bg-rose-500/10" }
        ].map((stat, i) => (
          <div key={i} className="bg-card/40 border border-border rounded-3xl p-6 lg:p-4 xl:p-6 flex items-center justify-between group hover:border-emerald-500/30 transition-all shadow-sm backdrop-blur-md min-w-0">
            <div className="space-y-1 min-w-0 mr-2">
              <p className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em] truncate">{stat.label}</p>
              <p className="text-3xl font-black text-foreground truncate">{stat.value}</p>
            </div>
            <div className={`w-14 h-14 lg:w-10 lg:h-10 xl:w-14 xl:h-14 rounded-2xl lg:rounded-xl xl:rounded-2xl ${stat.bg} flex items-center justify-center ${stat.color} group-hover:scale-110 transition-transform border border-border/50 shadow-inner shrink-0`}>
              <stat.icon className="w-7 h-7 lg:w-5 lg:h-5 xl:w-7 xl:h-7" />
            </div>
          </div>
        ))}
      </div>

      {/* Employee Registry Table */}
      <div className="bg-card/30 border border-border rounded-[2.5rem] overflow-hidden shadow-2xl backdrop-blur-2xl">
        <div className="p-8 border-b border-border/50 flex flex-col md:flex-row md:items-center justify-between gap-6">
           <div className="relative flex-1 max-w-md">
             <Search className="w-5 h-5 absolute left-4 top-3.5 text-muted-foreground/50" />
             <input 
               value={searchQuery}
               onChange={(e) => setSearchQuery(e.target.value)}
               className="w-full bg-background/50 border border-border rounded-2xl py-3.5 pl-12 pr-6 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all" 
               placeholder="Search by name, ID, or designation..." 
             />
           </div>
           <div className="flex items-center gap-3">
             <Button variant="ghost" className="rounded-xl h-12 px-6 font-bold text-muted-foreground hover:bg-accent/10">
               <Filter className="w-5 h-5 mr-2" /> Filters
             </Button>
           </div>
        </div>
        
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-muted/30">
                <th className="px-8 py-5 text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em]">Professional</th>
                <th className="px-8 py-5 text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em]">Payroll & ID</th>
                <th className="px-8 py-5 text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em]">Contact</th>
                <th className="px-8 py-5 text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em]">Status</th>
                <th className="px-8 py-5 text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em] text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {loading ? (
                 <tr>
                    <td colSpan={5} className="px-8 py-32 text-center">
                      <div className="flex flex-col items-center gap-4">
                        <div className="w-10 h-10 border-4 border-emerald-500/20 border-t-emerald-500 rounded-full animate-spin" />
                        <span className="text-xs font-black uppercase tracking-[0.3em] animate-pulse">Syncing Personnel Data...</span>
                      </div>
                    </td>
                 </tr>
              ) : filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-8 py-16 text-center text-muted-foreground font-medium italic">
                    No staff members found matching &ldquo;{searchQuery}&rdquo;
                  </td>
                </tr>
              ) : filteredEmployees.map((emp) => (
                <tr key={emp.id} className="hover:bg-emerald-500/5 transition-colors group cursor-default">
                  <td className="px-8 py-6">
                    <div className="flex items-center gap-5">
                      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500/10 to-teal-500/10 flex items-center justify-center border border-emerald-500/20 group-hover:scale-105 transition-transform shadow-inner">
                        <Users className="w-7 h-7 text-emerald-600" />
                      </div>
                      <div>
                        <div className="text-lg font-black text-foreground group-hover:text-emerald-500 transition-colors">{emp.name}</div>
                        <div className="flex items-center gap-2 mt-1">
                           <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">{emp.designation || 'Specialist'}</span>
                           <span className="w-1 h-1 rounded-full bg-border" />
                           <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">{emp.department || 'Operations'}</span>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-8 py-6">
                    <div className="font-mono text-xs font-bold text-foreground/80">{emp.employee_id}</div>
                    <div className="text-[10px] font-black text-emerald-600 mt-1 uppercase tracking-widest">₹ {Number(emp.base_salary || 0).toLocaleString()} / MONTH</div>
                  </td>
                  <td className="px-8 py-6 space-y-1.5">
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground/70">
                      <Mail className="w-3.5 h-3.5 text-emerald-500" /> {emp.email}
                    </div>
                    <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                      <Phone className="w-3.5 h-3.5" /> {emp.phone || '--'}
                    </div>
                  </td>
                  <td className="px-8 py-6">
                    <div className={cn(
                      "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest border",
                      !emp.is_active 
                        ? "bg-rose-500/10 text-rose-600 border-rose-500/20" 
                        : emp.is_on_hold 
                          ? "bg-amber-500/10 text-amber-600 border-amber-500/20" 
                          : "bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                    )}>
                      {!emp.is_active ? (
                        <XCircle className="w-3 h-3" />
                      ) : emp.is_on_hold ? (
                        <AlertCircle className="w-3 h-3" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3" />
                      )}
                      {!emp.is_active ? "Deactivated" : emp.is_on_hold ? "On Hold" : "Active"}
                    </div>
                  </td>
                  <td className="px-8 py-6 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger className="h-12 w-12 rounded-2xl hover:bg-emerald-500/10 text-muted-foreground hover:text-emerald-500 transition-all flex items-center justify-center outline-none">
                        <MoreVertical className="w-6 h-6" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56 bg-card border-border rounded-2xl shadow-2xl p-2 z-50">
                        <DropdownMenuItem onClick={() => fetchProfile(emp.id)} className="flex items-center gap-3 p-3 rounded-xl cursor-pointer focus:bg-emerald-500/10 focus:text-emerald-500 font-bold text-sm">
                          <IdCard className="w-4 h-4" /> View Full Profile
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => openBasicEdit(emp)} className="flex items-center gap-3 p-3 rounded-xl cursor-pointer focus:bg-blue-500/10 focus:text-blue-500 text-blue-600 dark:text-blue-400 font-bold text-sm">
                          <Pencil className="w-4 h-4" /> Edit Employee
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => openEdit(emp)} className="flex items-center gap-3 p-3 rounded-xl cursor-pointer focus:bg-blue-500/10 focus:text-blue-500 font-bold text-sm">
                          <ExternalLink className="w-4 h-4" /> Modify Credentials
                        </DropdownMenuItem>
                        {emp.role?.name !== 'CLIENT' && emp.role?.name !== 'CLIENTS' && (
                          <DropdownMenuItem onClick={() => openSalaryStructure(emp)} className="flex items-center gap-3 p-3 rounded-xl cursor-pointer focus:bg-emerald-500/10 focus:text-emerald-600 text-emerald-600 font-bold text-sm">
                            <Banknote className="w-4 h-4" /> Salary Structure
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => openIndividualPermissions(emp)} className="flex items-center gap-3 p-3 rounded-xl cursor-pointer focus:bg-indigo-500/10 focus:text-indigo-500 text-indigo-600 dark:text-indigo-400 font-bold text-sm">
                          <ShieldCheck className="w-4 h-4" /> Section Permissions Override
                        </DropdownMenuItem>
                        {emp.is_active && (
                          <DropdownMenuItem onClick={() => handleToggleOnHold(emp)} className={`flex items-center gap-3 p-3 rounded-xl cursor-pointer font-bold text-sm ${emp.is_on_hold ? 'text-emerald-600 focus:bg-emerald-500/10' : 'text-amber-600 focus:bg-amber-500/10'}`}>
                            {emp.is_on_hold ? <><CheckCircle2 className="w-4 h-4" /> Resume Duty</> : <><AlertCircle className="w-4 h-4" /> Put on Hold</>}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => handleDeactivateEmployee(emp)} className={`flex items-center gap-3 p-3 rounded-xl cursor-pointer font-bold text-sm mt-1 border-t border-border ${emp.is_active ? 'text-rose-600 focus:bg-rose-500/10' : 'text-emerald-600 focus:bg-emerald-500/10'}`}>
                          {emp.is_active ? <><UserX className="w-4 h-4" /> Deactivate Staff</> : <><CheckCircle2 className="w-4 h-4" /> Reactivate Staff</>}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Professional Profile Dialog */}
      <Dialog open={openProfile} onOpenChange={setOpenProfile}>
        <DialogContent className="sm:max-w-[850px] bg-card border border-border text-foreground rounded-[2.5rem] p-0 overflow-hidden shadow-[0_25px_60px_-15px_rgba(0,0,0,0.3)] dark:shadow-2xl">
          {profileData && (
            <div className="flex flex-col max-h-[90vh] md:max-h-[85vh]">
              {/* Header Cover Banner */}
              <div className="h-36 bg-gradient-to-r from-emerald-600 via-teal-600 to-blue-600 relative shrink-0" />

              {/* Profile Header Block with Avatar and Name */}
              <div className="px-10 pb-6 pt-4 flex flex-col md:flex-row md:items-end justify-between gap-6 bg-card shrink-0 relative border-b border-border/40">
                 <div className="flex flex-col md:flex-row items-center md:items-end gap-6 text-center md:text-left">
                    <div className="w-28 h-28 rounded-3xl bg-card border-4 border-card shadow-2xl flex items-center justify-center -mt-16 relative z-10 shrink-0 select-none">
                       <Users className="w-12 h-12 text-emerald-600" />
                    </div>
                    <div className="mb-1">
                       <h2 className="text-3xl font-black tracking-tight text-foreground">{profileData.name}</h2>
                       <p className="text-muted-foreground font-extrabold uppercase tracking-widest text-[10px] mt-1.5 flex items-center justify-center md:justify-start gap-2">
                         <span className="text-emerald-600 bg-emerald-500/10 px-2 py-0.5 rounded-md">{profileData.designation || 'Specialist'}</span>
                         <span className="text-muted-foreground/30">•</span>
                         <span>{profileData.department || 'Operations'}</span>
                       </p>
                    </div>
                 </div>
                 <div className="flex items-center gap-3 justify-center shrink-0 pb-1">
                     <Button
                       type="button"
                       onClick={() => {
                         setOpenProfile(false);
                         openIndividualPermissions(profileData);
                       }}
                       className="bg-indigo-600 hover:bg-indigo-500 text-white border-0 shadow-lg shadow-indigo-500/20 rounded-xl font-black text-[10px] uppercase tracking-widest px-6 h-11 transition-all active:scale-95 flex items-center gap-2"
                     >
                       <ShieldCheck className="w-4 h-4" /> Section Access
                     </Button>
                     <Button 
                       onClick={() => openSalaryStructure(profileData)}
                       variant="outline"
                       className="border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10 text-emerald-600 rounded-xl font-black text-[10px] uppercase tracking-widest px-5 h-11 transition-all active:scale-95 flex items-center gap-2"
                     >
                       <Banknote className="w-4 h-4" /> Salary Structure
                     </Button>
                     <Button 
                       onClick={() => {
                         setPromoteForm({
                           amount: profileData.base_salary?.toString() || "",
                           designation: profileData.designation || "",
                           effective_date: new Date().toISOString().split('T')[0],
                           reason: "Career Progression"
                         });
                         setOpenPromoteDialog(true);
                       }}
                       className="bg-emerald-600 hover:bg-emerald-500 text-white border-0 shadow-lg shadow-emerald-500/20 rounded-xl font-black text-[10px] uppercase tracking-widest px-6 h-11 transition-all active:scale-95 flex items-center gap-2"
                     >
                       <Award className="w-4 h-4" /> Promote / Hike
                     </Button>
                 </div>
              </div>

              {/* Navigation Tabs */}
              <div className="flex px-10 border-b border-border bg-muted/20 shrink-0">
                 <button 
                   onClick={() => setProfileTab("overview")}
                   className={cn("px-6 py-4 text-[10px] font-black uppercase tracking-widest transition-all border-b-2 -mb-px flex items-center gap-2", 
                     profileTab === 'overview' ? "border-emerald-500 text-emerald-600" : "border-transparent text-muted-foreground hover:text-foreground"
                   )}
                 >
                   <IdCard className="w-4 h-4" /> Profile Overview
                 </button>
                 <button 
                   onClick={() => setProfileTab("history")}
                   className={cn("px-6 py-4 text-[10px] font-black uppercase tracking-widest transition-all border-b-2 -mb-px flex items-center gap-2", 
                     profileTab === 'history' ? "border-emerald-500 text-emerald-600" : "border-transparent text-muted-foreground hover:text-foreground"
                   )}
                 >
                   <History className="w-4 h-4" /> Career History
                 </button>
              </div>

              {/* Scrollable Content Container */}
              <div className="flex-1 p-10 overflow-y-auto scrollbar-hide bg-background/30">
                {profileTab === 'overview' ? (
                  <div className="space-y-10">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                       <div className="bg-card border border-border/80 p-6 rounded-[1.5rem] shadow-sm hover:border-emerald-500/20 transition-all flex flex-col justify-between h-28">
                          <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Employee ID</p>
                          <p className="text-xl font-mono font-black text-foreground">{profileData.employee_id || 'N/A'}</p>
                       </div>
                       <div className="bg-card border border-border/80 p-6 rounded-[1.5rem] shadow-sm hover:border-emerald-500/20 transition-all flex flex-col justify-between h-28">
                          <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Joining Date</p>
                          <p className="text-xl font-black text-foreground">
                            {profileData.join_date ? new Date(profileData.join_date).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }) : 'N/A'}
                          </p>
                       </div>
                       <div className="bg-emerald-500/5 border border-emerald-500/20 p-6 rounded-[1.5rem] shadow-sm hover:bg-emerald-500/10 transition-all flex flex-col justify-between h-28">
                          <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest">Current Salary</p>
                          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                            ₹{profileData.base_salary ? Number(profileData.base_salary).toLocaleString() : '0'}
                          </p>
                       </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
                      {/* Left: Identity & Info */}
                      <div className="space-y-6">
                        <h3 className="text-lg font-black flex items-center gap-2.5 text-foreground">
                          <BadgeCheck className="w-5 h-5 text-emerald-500" /> Identity & Compliance
                        </h3>
                        <div className="space-y-4 bg-card border border-border p-6 rounded-[1.8rem] shadow-sm">
                          <div className="flex justify-between border-b border-border/50 pb-3.5 items-center">
                             <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">PAN Number</span>
                             <span className="text-xs font-mono font-black uppercase text-foreground">{profileData.pan_number || 'PENDING'}</span>
                          </div>
                          <div className="flex justify-between border-b border-border/50 pb-3.5 items-center">
                             <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Aadhar Number</span>
                             <span className="text-xs font-mono font-black text-foreground">{profileData.aadhar_number || 'PENDING'}</span>
                          </div>
                          <div className="flex justify-between border-b border-border/50 pb-3.5 items-center">
                             <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Appointment Date</span>
                             <span className="text-xs font-black text-foreground">
                               {profileData.join_date ? new Date(profileData.join_date).toLocaleDateString([], { day: '2-digit', month: 'long', year: 'numeric' }) : 'N/A'}
                             </span>
                          </div>
                          <div className="flex justify-between border-b border-border/50 pb-3.5 items-center">
                             <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">PF Status</span>
                             <span className="text-xs font-black text-foreground">
                               {profileData.pf_applicable ? `Yes (${profileData.pf_number || 'N/A'}) - ${profileData.pf_contribution_type === 'PERCENTAGE' ? `${profileData.pf_contribution_value}%` : `₹${Number(profileData.pf_contribution_value).toLocaleString()}`}` : 'No'}
                             </span>
                          </div>
                          <div className="flex justify-between border-b border-border/50 pb-3.5 items-center">
                             <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">ESI Status</span>
                             <span className="text-xs font-black text-foreground">
                               {profileData.esi_applicable ? `Yes (${profileData.esi_number || 'N/A'}) - ${profileData.esi_contribution_type === 'PERCENTAGE' ? `${profileData.esi_contribution_value}%` : `₹${Number(profileData.esi_contribution_value).toLocaleString()}`}` : 'No'}
                             </span>
                          </div>
                          <div className="flex justify-between border-b border-border/50 pb-3.5 items-center">
                             <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Grade / UAN</span>
                             <span className="text-xs font-mono font-black text-foreground">
                               {profileData.grade || 'N/A'} {profileData.uan_number ? `• UAN ${profileData.uan_number}` : ''}
                             </span>
                          </div>
                          <div className="flex justify-between items-center">
                             <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Bank Account</span>
                             <span className="text-xs font-mono font-black text-foreground">
                               {profileData.bank_name ? `${profileData.bank_name} (${profileData.bank_account_number || 'N/A'})` : (profileData.bank_account_number || 'PENDING')}
                             </span>
                          </div>
                        </div>
                        
                        <div className="space-y-2">
                           <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-widest flex items-center gap-2"><MapPin className="w-3.5 h-3.5 text-rose-500" /> Registered Address</h4>
                           <p className="text-xs font-bold text-foreground/80 bg-card border border-border p-5 rounded-[1.5rem] leading-relaxed italic shadow-inner">
                             {profileData.address || 'Address details not updated in registry.'}
                           </p>
                        </div>
                      </div>

                      {/* Right: Performance & Logs */}
                      <div className="space-y-6">
                        <h3 className="text-lg font-black flex items-center gap-2.5 text-foreground">
                          <TrendingUp className="w-5 h-5 text-blue-500" /> Performance & Analytics
                        </h3>
                        <div className="grid grid-cols-2 gap-4">
                           <div className="bg-blue-500/5 border border-blue-500/20 p-6 rounded-[1.5rem] text-center shadow-sm">
                              <p className="text-3xl font-black text-blue-600">{profileData.stats?.attendance_rate || 0}%</p>
                              <p className="text-[9px] font-black text-blue-500 uppercase tracking-widest mt-1.5">Attendance Rate</p>
                           </div>
                           <div className="bg-amber-500/5 border border-amber-500/20 p-6 rounded-[1.5rem] text-center shadow-sm">
                              <p className="text-3xl font-black text-amber-600">{profileData.stats?.present_days || 0}</p>
                              <p className="text-[9px] font-black text-amber-500 uppercase tracking-widest mt-1.5">Days Present</p>
                           </div>
                        </div>

                        <div className="space-y-4">
                           <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center justify-between">
                             Recent Attendance Logs
                             <Clock className="w-4 h-4 text-emerald-500" />
                           </p>
                           <div className="space-y-2">
                             {profileData.attendance && profileData.attendance.length > 0 ? profileData.attendance.slice(0, 3).map((a: any, i: number) => (
                               <div key={i} className="flex items-center justify-between p-3.5 rounded-[1rem] bg-card border border-border/80 hover:border-emerald-500/20 transition-colors shadow-sm">
                                 <div className="flex items-center gap-3">
                                   <div className="w-2 h-2 rounded-full bg-emerald-500" />
                                   <span className="text-xs font-bold text-foreground/80">
                                     {new Date(a.date).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })}
                                   </span>
                                 </div>
                                 <span className="text-[9px] font-black uppercase tracking-widest text-emerald-600 bg-emerald-500/10 px-2.5 py-1 rounded-md">{a.status}</span>
                               </div>
                             )) : (
                               <p className="text-xs text-muted-foreground italic bg-card border border-border p-4 rounded-xl text-center">No recent attendance logs found.</p>
                             )}
                           </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-8">
                    <div className="flex items-center justify-between">
                       <h3 className="text-xl font-black flex items-center gap-2.5 text-foreground">
                         <History className="w-6 h-6 text-emerald-600" /> Career Journey
                       </h3>
                       <div className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">Growth Timeline</div>
                    </div>

                    <div className="relative border-l-2 border-dashed border-border ml-4 space-y-10 py-4">
                       {profileData.salary_history && profileData.salary_history.length > 0 ? profileData.salary_history.map((h: any, i: number) => (
                          <div key={i} className="relative pl-10 group">
                             <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-emerald-500 border-4 border-card group-hover:scale-125 transition-transform" />
                             <div className="bg-card border border-border rounded-[1.8rem] p-6 shadow-sm hover:shadow-md hover:border-emerald-500/20 transition-all">
                                <div className="flex items-center justify-between mb-4">
                                   <span className="text-sm font-black text-foreground">{h.designation}</span>
                                   <span className="text-[9px] font-black uppercase text-emerald-600 bg-emerald-500/10 px-3 py-1.5 rounded-full">
                                     {new Date(h.effective_date).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })}
                                   </span>
                                </div>
                                <div className="flex items-end justify-between">
                                   <div>
                                      <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest mb-1">Monthly Salary</p>
                                      <p className="text-2xl font-black text-foreground">₹{Number(h.amount).toLocaleString()}</p>
                                   </div>
                                   <div className="text-right">
                                      <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest mb-1">Increment Trigger</p>
                                      <p className="text-xs font-black text-emerald-600 italic">{h.reason}</p>
                                   </div>
                                </div>
                             </div>
                          </div>
                       )) : (
                          <div className="pl-10">
                            <p className="text-sm text-muted-foreground italic bg-card border border-dashed border-border/80 p-8 rounded-[1.8rem]">
                              Initial appointment records for this employee are pending documentation in the digital vault.
                            </p>
                          </div>
                       )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Promotion / Hike Dialog */}
      <Dialog open={openPromoteDialog} onOpenChange={setOpenPromoteDialog}>
        <DialogContent className="sm:max-w-[500px] bg-card border-border text-foreground rounded-[2.5rem] shadow-2xl p-8">
           <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-emerald-500 to-teal-500" />
           <DialogHeader>
             <DialogTitle className="text-2xl font-black flex items-center gap-3">
               <Award className="w-6 h-6 text-emerald-600" /> Career Advancement
             </DialogTitle>
             <DialogDescription className="font-medium">
               Official record update for <span className="font-black text-foreground">{profileData?.name}</span>
             </DialogDescription>
           </DialogHeader>

           <form onSubmit={handlePromote} className="space-y-6 mt-6">
              <div className="space-y-4 bg-accent/5 p-6 rounded-3xl border border-border/50">
                 <div className="space-y-2">
                    <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">New Designation *</Label>
                    <Input 
                      required
                      value={promoteForm.designation}
                      onChange={(e) => setPromoteForm({...promoteForm, designation: e.target.value})}
                      placeholder="e.g. Senior Safety Engineer"
                      className="h-12 bg-background border-border rounded-xl font-bold"
                    />
                 </div>
                 <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                       <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">New Base Salary *</Label>
                       <div className="relative">
                          <span className="absolute left-3 top-3.5 text-muted-foreground font-bold">₹</span>
                          <Input 
                            required
                            type="number"
                            value={promoteForm.amount}
                            onChange={(e) => setPromoteForm({...promoteForm, amount: e.target.value})}
                            className="h-12 bg-background border-border rounded-xl pl-8 font-black"
                          />
                       </div>
                    </div>
                    <div className="space-y-2">
                       <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Effective Date *</Label>
                       <Input 
                         required
                         type="date"
                         value={promoteForm.effective_date}
                         onChange={(e) => setPromoteForm({...promoteForm, effective_date: e.target.value})}
                         className="h-12 bg-background border-border rounded-xl font-bold"
                       />
                    </div>
                 </div>
                 <div className="space-y-2">
                    <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Reason for Change</Label>
                    <select 
                      value={promoteForm.reason}
                      onChange={(e) => setPromoteForm({...promoteForm, reason: e.target.value})}
                      className="w-full h-12 px-4 bg-background border border-border rounded-xl text-sm font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none appearance-none"
                    >
                       <option value="Annual Appraisal">Annual Appraisal</option>
                       <option value="Promotion">Promotion</option>
                       <option value="Market Adjustment">Market Adjustment</option>
                       <option value="Joining Correction">Joining Correction</option>
                    </select>
                 </div>
              </div>

              <DialogFooter>
                 <Button type="button" variant="ghost" onClick={() => setOpenPromoteDialog(false)} className="rounded-xl font-bold">Cancel</Button>
                 <Button type="submit" className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl font-black uppercase tracking-widest px-8 shadow-lg shadow-emerald-500/20">
                    Authorize Change
                 </Button>
              </DialogFooter>
           </form>
        </DialogContent>
      </Dialog>

      {/* Edit Profile Dialog */}
      <Dialog open={openEditDialog} onOpenChange={setOpenEditDialog}>
        <DialogContent className="sm:max-w-[600px] bg-card border-border text-foreground rounded-3xl shadow-2xl p-8">
          <DialogHeader>
            <DialogTitle className="text-2xl font-black flex items-center gap-2">
              <ExternalLink className="w-6 h-6 text-blue-600" /> Modify Staff Registry
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleUpdateEmployee} className="space-y-6 mt-6">
            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Designation</Label>
                <select 
                  value={editForm.designation} 
                  onChange={(e) => setEditForm({...editForm, designation: e.target.value})} 
                  className="w-full h-12 px-4 bg-background border border-border rounded-xl focus:ring-blue-500 focus:outline-none appearance-none"
                >
                  <option value="" disabled>Select Designation</option>
                  {roles.map(r => (
                    <option key={r.id} value={r.name.replace(/_/g, ' ')}>{r.name.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Department</Label>
                <select 
                  value={editForm.department} 
                  onChange={(e) => setEditForm({...editForm, department: e.target.value})} 
                  className="w-full h-12 px-4 bg-background border border-border rounded-xl focus:ring-blue-500 focus:outline-none appearance-none"
                >
                  <option value="" disabled>Select Department</option>
                  <option value="Human Resources">Human Resources</option>
                  <option value="Sales & CRM">Sales & CRM</option>
                  <option value="Engineering & Field Operations">Engineering & Field Operations</option>
                  <option value="Administration">Administration</option>
                  <option value="Finance">Finance</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Monthly Base Salary</Label>
                <Input type="number" value={editForm.base_salary} onChange={(e) => setEditForm({...editForm, base_salary: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500 font-mono" />
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Contact Number</Label>
                <Input value={editForm.phone} onChange={(e) => setEditForm({...editForm, phone: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Grade</Label>
                <Input value={editForm.grade} onChange={(e) => setEditForm({...editForm, grade: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500" placeholder="e.g. G2" />
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">UAN Number</Label>
                <Input value={editForm.uan_number} onChange={(e) => setEditForm({...editForm, uan_number: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500 font-mono" placeholder="UAN" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Bank Name</Label>
                <Input value={editForm.bank_name} onChange={(e) => setEditForm({...editForm, bank_name: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500" placeholder="Bank Name" />
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Bank Account Number</Label>
                <Input value={editForm.bank_account_number} onChange={(e) => setEditForm({...editForm, bank_account_number: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500 font-mono" placeholder="Account Number" />
              </div>
            </div>

            <div className="border-t border-border/50 pt-6 space-y-4">
              <h4 className="text-sm font-black uppercase tracking-wider text-blue-600">PF Configuration</h4>
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-widest opacity-70">PF Applicable</Label>
                  <select
                    value={editForm.pf_applicable ? "true" : "false"}
                    onChange={(e) => setEditForm({ ...editForm, pf_applicable: e.target.value === "true" })}
                    className="w-full h-12 px-4 bg-background border border-border rounded-xl focus:ring-blue-500 focus:outline-none appearance-none"
                  >
                    <option value="false">No</option>
                    <option value="true">Yes</option>
                  </select>
                </div>
                {editForm.pf_applicable && (
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">PF Number</Label>
                    <Input
                      value={editForm.pf_number}
                      onChange={(e) => setEditForm({ ...editForm, pf_number: e.target.value })}
                      className="h-12 bg-background border-border rounded-xl focus:ring-blue-500"
                      placeholder="PF Number"
                    />
                  </div>
                )}
              </div>
              {editForm.pf_applicable && (
                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">PF Contribution Type</Label>
                    <select
                      value={editForm.pf_contribution_type}
                      onChange={(e) => setEditForm({ ...editForm, pf_contribution_type: e.target.value })}
                      className="w-full h-12 px-4 bg-background border border-border rounded-xl focus:ring-blue-500 focus:outline-none appearance-none"
                    >
                      <option value="PERCENTAGE">Percentage (%)</option>
                      <option value="FIXED">Fixed Amount (₹)</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">
                      PF Contribution Value ({editForm.pf_contribution_type === 'PERCENTAGE' ? '%' : '₹'})
                    </Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={editForm.pf_contribution_value}
                      onChange={(e) => setEditForm({ ...editForm, pf_contribution_value: e.target.value })}
                      className="h-12 bg-background border-border rounded-xl focus:ring-blue-500 font-mono"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-border/50 pt-6 space-y-4">
              <h4 className="text-sm font-black uppercase tracking-wider text-blue-600">ESI Configuration</h4>
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-widest opacity-70">ESI Applicable</Label>
                  <select
                    value={editForm.esi_applicable ? "true" : "false"}
                    onChange={(e) => setEditForm({ ...editForm, esi_applicable: e.target.value === "true" })}
                    className="w-full h-12 px-4 bg-background border border-border rounded-xl focus:ring-blue-500 focus:outline-none appearance-none"
                  >
                    <option value="false">No</option>
                    <option value="true">Yes</option>
                  </select>
                </div>
                {editForm.esi_applicable && (
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">ESI Number</Label>
                    <Input
                      value={editForm.esi_number}
                      onChange={(e) => setEditForm({ ...editForm, esi_number: e.target.value })}
                      className="h-12 bg-background border-border rounded-xl focus:ring-blue-500"
                      placeholder="ESI Number"
                    />
                  </div>
                )}
              </div>
              {editForm.esi_applicable && (
                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">ESI Contribution Type</Label>
                    <select
                      value={editForm.esi_contribution_type}
                      onChange={(e) => setEditForm({ ...editForm, esi_contribution_type: e.target.value })}
                      className="w-full h-12 px-4 bg-background border border-border rounded-xl focus:ring-blue-500 focus:outline-none appearance-none"
                    >
                      <option value="PERCENTAGE">Percentage (%)</option>
                      <option value="FIXED">Fixed Amount (₹)</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-widest opacity-70">
                      ESI Contribution Value ({editForm.esi_contribution_type === 'PERCENTAGE' ? '%' : '₹'})
                    </Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={editForm.esi_contribution_value}
                      onChange={(e) => setEditForm({ ...editForm, esi_contribution_value: e.target.value })}
                      className="h-12 bg-background border-border rounded-xl focus:ring-blue-500 font-mono"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-6 border-t border-border/50 pt-6">
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Emergency Contact</Label>
                <Input value={editForm.emergency_contact_name} onChange={(e) => setEditForm({...editForm, emergency_contact_name: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500" />
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-widest opacity-70">Emergency Phone</Label>
                <Input value={editForm.emergency_contact_phone} onChange={(e) => setEditForm({...editForm, emergency_contact_phone: e.target.value})} className="h-12 bg-background border-border rounded-xl focus:ring-blue-500" />
              </div>
            </div>

            <DialogFooter className="pt-6 border-t border-border/50">
              <Button type="submit" disabled={submitting} className="w-full h-14 bg-blue-600 hover:bg-blue-500 text-lg font-black rounded-2xl">
                {submitting ? "Updating Registry..." : "Synchronize Records"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Employee Dialog — name, email, phone */}
      <Dialog open={openBasicEditDialog} onOpenChange={setOpenBasicEditDialog}>
        <DialogContent className="sm:max-w-[480px] bg-card border-border text-foreground rounded-3xl shadow-2xl p-8">
          <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-blue-500 to-indigo-500 rounded-t-3xl" />
          <DialogHeader>
            <DialogTitle className="text-2xl font-black flex items-center gap-3">
              <Pencil className="w-6 h-6 text-blue-600" /> Edit Employee Info
            </DialogTitle>
            <DialogDescription className="font-medium">
              Update personal details for <span className="font-black text-foreground">{selectedEmployee?.name}</span>
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleBasicUpdateEmployee} className="space-y-5 mt-6">
            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Full Name *</Label>
              <Input
                required
                value={basicEditForm.name}
                onChange={(e) => setBasicEditForm({...basicEditForm, name: e.target.value})}
                placeholder="e.g. Rahul Sharma"
                className="h-12 bg-background border-border rounded-xl font-bold focus:ring-blue-500"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Email Address *</Label>
              <Input
                required
                type="email"
                value={basicEditForm.email}
                onChange={(e) => setBasicEditForm({...basicEditForm, email: e.target.value})}
                placeholder="e.g. rahul@globalsafety.com"
                className="h-12 bg-background border-border rounded-xl font-bold focus:ring-blue-500"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Contact Number</Label>
              <Input
                value={basicEditForm.phone}
                onChange={(e) => setBasicEditForm({...basicEditForm, phone: e.target.value})}
                placeholder="+91 98765 43210"
                className="h-12 bg-background border-border rounded-xl font-bold focus:ring-blue-500"
              />
            </div>

            <DialogFooter className="pt-4">
              <Button type="button" variant="ghost" onClick={() => setOpenBasicEditDialog(false)} className="rounded-xl font-bold">
                Cancel
              </Button>
              <Button type="submit" disabled={submitting} className="bg-blue-600 hover:bg-blue-500 text-white rounded-2xl font-black px-8 shadow-lg shadow-blue-500/20">
                {submitting ? "Saving..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Individual Section Access & Permissions Dialog */}
      <Dialog open={openPermissionsDialog} onOpenChange={setOpenPermissionsDialog}>
        <DialogContent className="sm:max-w-[760px] bg-card border-border text-foreground rounded-3xl shadow-2xl p-0 overflow-hidden max-h-[90vh] flex flex-col">
          <div className="p-6 border-b border-border bg-gradient-to-r from-indigo-500/10 via-blue-500/10 to-teal-500/10">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <DialogTitle className="text-xl font-black text-foreground">
                  Individual Section Permissions Override
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Showing effective permissions for <span className="font-bold text-foreground">{selectedPermEmployee?.name}</span> ({selectedPermEmployee?.designation || 'Staff'})
                  {employeeRoleNames.length > 0 && (
                    <> • Role: <span className="font-bold text-foreground">{employeeRoleNames.join(", ").replace(/_/g, " ")}</span></>
                  )}. Inherited role permissions are pre-checked; click any item to grant or deny an individual override.
                </DialogDescription>
              </div>
            </div>
          </div>

          <div className="p-6 overflow-y-auto space-y-6 flex-1">
            {loadingPerms ? (
              <div className="py-20 flex flex-col items-center justify-center gap-3">
                <div className="w-8 h-8 border-4 border-indigo-500/20 border-t-indigo-500 rounded-full animate-spin" />
                <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest">Loading individual permissions...</p>
              </div>
            ) : (
              PERMISSION_SECTIONS.map((sec, idx) => {
                const SecIcon = sec.icon;
                const secPermIds = sec.permissions.map(p => p.id);
                const allEffective = secPermIds.every(id => isPermEffectivelyAllowed(id));

                return (
                  <div key={idx} className="border border-border rounded-2xl p-5 bg-background/50 hover:bg-background transition-all space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className={cn("w-9 h-9 rounded-xl flex items-center justify-center border bg-gradient-to-br", sec.color)}>
                          <SecIcon className="w-4 h-4" />
                        </div>
                        <div>
                          <h4 className="text-sm font-bold text-foreground">{sec.title}</h4>
                          <p className="text-xs text-muted-foreground mt-0.5">{sec.description}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleSection(secPermIds)}
                        className={cn(
                          "text-[11px] font-bold px-3 py-1 rounded-lg border transition-all active:scale-95 shrink-0",
                          allEffective 
                            ? "bg-rose-500/10 text-rose-600 border-rose-500/20 hover:bg-rose-500/20"
                            : "bg-indigo-500/10 text-indigo-600 border-indigo-500/20 hover:bg-indigo-500/20"
                        )}
                      >
                        {allEffective ? "Revoke All in Section" : "Grant All in Section"}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                      {sec.permissions.map((p) => {
                        const isInherited = rolePerms.includes(p.id);
                        const isDenied = denyPerms.includes(p.id);
                        const isAllowOverride = !isDenied && allowPerms.includes(p.id) && !isInherited;
                        const isEffective = !isDenied && (isInherited || allowPerms.includes(p.id));

                        return (
                          <div
                            key={p.id}
                            onClick={() => handleTogglePerm(p.id)}
                            className={cn(
                              "p-3 rounded-xl border cursor-pointer transition-all flex items-start gap-3 select-none",
                              isDenied
                                ? "bg-rose-500/10 border-rose-500/30 text-foreground"
                                : isAllowOverride
                                  ? "bg-indigo-500/10 border-indigo-500/30 text-foreground"
                                  : isInherited
                                    ? "bg-emerald-500/10 border-emerald-500/30 text-foreground"
                                    : "bg-muted/10 border-border/70 hover:border-border text-muted-foreground hover:bg-muted/20"
                            )}
                          >
                            <div className={cn(
                              "w-5 h-5 rounded-md border flex items-center justify-center mt-0.5 shrink-0 transition-colors",
                              isDenied
                                ? "bg-rose-600 border-rose-600 text-white"
                                : isAllowOverride
                                  ? "bg-indigo-600 border-indigo-600 text-white"
                                  : isEffective
                                    ? "bg-emerald-600 border-emerald-600 text-white"
                                    : "border-muted-foreground/30 bg-background"
                            )}>
                              {isDenied ? (
                                <XCircle className="w-3.5 h-3.5 stroke-[2.5]" />
                              ) : isEffective ? (
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              ) : null}
                            </div>
                            <div className="space-y-0.5 flex-1">
                              <div className="text-xs font-bold leading-tight flex items-center flex-wrap gap-1.5">
                                {p.label}
                                {isDenied ? (
                                  <span className="text-[9px] font-black uppercase tracking-wider bg-rose-500/20 text-rose-600 dark:text-rose-400 px-1.5 py-0.5 rounded">
                                    Denied Override
                                  </span>
                                ) : isAllowOverride ? (
                                  <span className="text-[9px] font-black uppercase tracking-wider bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 px-1.5 py-0.5 rounded">
                                    Individual Allow
                                  </span>
                                ) : isInherited ? (
                                  <span className="text-[9px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 px-1.5 py-0.5 rounded">
                                    Inherited from Role
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-muted-foreground leading-snug">
                                {p.desc}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="p-5 border-t border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-muted-foreground">
              <span className="font-bold text-foreground">
                {new Set([...rolePerms, ...allowPerms].filter(p => !denyPerms.includes(p))).size}
              </span>{" "}
              effective permission(s) •{" "}
              <span className="font-bold text-foreground">{allowPerms.length + denyPerms.length}</span>{" "}
              individual override(s) active
              {(allowPerms.length > 0 || denyPerms.length > 0) && (
                <> ({allowPerms.length} allow, {denyPerms.length} deny)</>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              {(allowPerms.length > 0 || denyPerms.length > 0) && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={savingPerms || loadingPerms}
                  onClick={handleResetToRoleDefaults}
                  className="rounded-xl font-bold text-xs"
                >
                  Reset to Role Defaults
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                onClick={() => setOpenPermissionsDialog(false)}
                className="rounded-xl font-bold text-xs"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={savingPerms || loadingPerms}
                onClick={handleSaveIndividualPermissions}
                className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold text-xs px-6 shadow-lg shadow-indigo-600/20 flex items-center gap-2"
              >
                {savingPerms && <div className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin" />}
                Save Permissions
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Salary Structure Management Dialog */}
      <Dialog open={openSalaryModal} onOpenChange={setOpenSalaryModal}>
        <DialogContent className="sm:max-w-[780px] bg-card border-border text-foreground rounded-[2rem] shadow-2xl p-8 max-h-[90vh] overflow-y-auto scrollbar-hide">
          <DialogHeader>
            <DialogTitle className="text-2xl font-black flex items-center gap-2.5">
              <Banknote className="w-6 h-6 text-emerald-600" /> Salary Structure
            </DialogTitle>
            <DialogDescription className="text-xs font-medium">
              Configure independent Earnings and Deductions for{" "}
              <span className="font-bold text-foreground">{salaryModalEmployee?.name}</span>{" "}
              ({salaryModalEmployee?.employee_id || "Staff"}). Components already referenced by historical payroll snapshots are soft-archived rather than hard-deleted.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4">
            <SalaryStructureEditor
              mode="live"
              components={liveSalaryComponents}
              loading={loadingSalaryComponents}
              onLiveAdd={handleLiveAddComponent}
              onLiveUpdate={handleLiveUpdateComponent}
              onLiveDelete={handleLiveDeleteComponent}
            />
          </div>

          <DialogFooter className="pt-4 border-t border-border/50">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpenSalaryModal(false)}
              className="rounded-xl font-bold text-xs"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
