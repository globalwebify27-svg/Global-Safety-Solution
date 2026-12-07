"use client";

import { useEffect, useState, useMemo } from "react";
import { useAuthStore } from "@/store/auth";
import { API_BASE_URL } from "@/lib/config";
import { LogOut, Home, Users, FolderKanban, ShieldCheck, Settings, BadgeCheck, UserCircle, Target, FileSpreadsheet, Package, Monitor, FolderLock, Menu, X, Banknote, ClipboardCheck, ChevronDown, ChevronRight, Calculator, Mail } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationCenter } from "@/components/notification-center";
import { toast } from "sonner";
import Image from "next/image";

const navigation = [
  // MAIN
  { name: "Overview",          category: "MAIN",                 href: "/dashboard",             icon: Home,            module: "DASHBOARD" },

  // SALES & CRM
  { name: "Sales Pipeline",    category: "SALES & CRM",          href: "/dashboard/leads",       icon: Target,          module: "LEADS" },
  { name: "Quotation Hub",     category: "SALES & CRM",          href: "/dashboard/quotations",  icon: FileSpreadsheet, module: "QUOTATIONS" },

  // CLIENTS & OPERATIONS
  { name: "Client Management", category: "CLIENTS & OPERATIONS", href: "/dashboard/clients",     icon: Users,           module: "CLIENTS" },
  { name: "Operations",        category: "CLIENTS & OPERATIONS", href: "/dashboard/operations",  icon: FolderKanban,    module: "OPERATIONS" },
  { name: "Site Inspections",  category: "CLIENTS & OPERATIONS", href: "/dashboard/inspections", icon: ClipboardCheck,  module: "INSPECTIONS" },

  // COMPLIANCE & VAULT
  { name: "Compliance & Digital Vault", category: "COMPLIANCE & VAULT", href: "/dashboard/documents", icon: FolderLock, module: "VAULT" },

  // FINANCE & ACCOUNTING
  { name: "Finance & Invoices",category: "FINANCE & ACCOUNTING",href: "/dashboard/finance",     icon: Banknote,        module: "FINANCE" },
  { name: "Accounting Hub",    category: "FINANCE & ACCOUNTING",href: "/dashboard/accounting",  icon: Calculator,      module: "FINANCE" },

  // ASSETS & INVENTORY
  { name: "Inventory Ledger",  category: "ASSETS & INVENTORY",  href: "/dashboard/inventory",   icon: Package,         module: "INVENTORY" },
  { name: "Asset Registry",    category: "ASSETS & INVENTORY",  href: "/dashboard/assets",      icon: Monitor,         module: "ASSETS" },

  // HR & TEAM
  { name: "Staff Directory",   category: "HR & TEAM",            href: "/dashboard/employees",   icon: UserCircle,      module: "HR",         isHrGroup: true },
  { name: "Payroll Hub",       category: "HR & TEAM",            href: "/dashboard/payroll",     icon: Banknote,        module: "PAYROLL",    isHrGroup: true },
  { name: "Attendance Hub",    category: "HR & TEAM",            href: "/dashboard/attendance",  icon: BadgeCheck,      module: "ATTENDANCE", isHrGroup: true },

  // SYSTEM
  { name: "Settings",          category: "SYSTEM",               href: "/dashboard/settings",    icon: Settings,        module: "SYSTEM" },
  { name: "Email Management",  category: "SYSTEM",               href: "/dashboard/settings/email-management", icon: Mail, module: "SYSTEM" },
  { name: "Field Task Board",  category: "SYSTEM",               href: "/dashboard/field-tasks", icon: ClipboardCheck,  module: "FIELD_TASKS" },
];

// Helper to format any role dynamically into Title Case (e.g. SUPER_ADMIN -> Super Admin, CLIENT -> Client, SALES_EXECUTIVE -> Sales Executive)
const getDisplayRole = (u: any) => {
  if (!u) return "User";
  let rawRole = u?.role || u?.roles?.[0]?.role?.name || u?.roles?.[0]?.name || u?.designation;
  if (!rawRole) return "Staff";

  return rawRole
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (char: string) => char.toUpperCase());
};

// Helper for dynamic badge color themes based on role type (with generic elegant fallback for custom roles)
const getRoleBadgeStyle = (u: any) => {
  const roleStr = (u?.role || u?.roles?.[0]?.role?.name || u?.designation || "").toUpperCase();
  
  if (roleStr.includes("SUPER") || roleStr.includes("ADMIN")) {
    return {
      dotColor: "bg-blue-500",
      badgeBg: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
    };
  }
  if (roleStr.includes("CA") || roleStr.includes("ACCOUNT") || roleStr.includes("FINANCE")) {
    return {
      dotColor: "bg-emerald-500",
      badgeBg: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
    };
  }
  if (roleStr.includes("SALES") || roleStr.includes("LEAD")) {
    return {
      dotColor: "bg-amber-500",
      badgeBg: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
    };
  }
  if (roleStr.includes("HR")) {
    return {
      dotColor: "bg-purple-500",
      badgeBg: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
    };
  }
  if (roleStr.includes("FIELD") || roleStr.includes("ENGINEER") || roleStr.includes("TECH") || roleStr.includes("INSPECT")) {
    return {
      dotColor: "bg-cyan-500",
      badgeBg: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/20",
    };
  }
  if (roleStr.includes("CLIENT")) {
    return {
      dotColor: "bg-indigo-500",
      badgeBg: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20",
    };
  }
  
  // Sleek default theme for future custom roles created by admin
  return {
    dotColor: "bg-slate-400",
    badgeBg: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20",
  };
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [orgName, setOrgName] = useState("");
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isHrMenuOpen, setIsHrMenuOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { logout, token, user } = useAuthStore();

  const allowedModulesForRole: Record<string, string[]> = {
    'SUPER_ADMIN': [
      "DASHBOARD", "QUOTATIONS", "LEADS", "CLIENTS", "FINANCE", 
      "HR", "PAYROLL", "ATTENDANCE", "INSPECTIONS", "OPERATIONS", 
      "COMPLIANCE", "VAULT", "INVENTORY", "ASSETS", "SYSTEM"
    ],
    'HR_MANAGER': [
      "DASHBOARD", "HR", "PAYROLL", "ATTENDANCE", "VAULT"
    ],
    'FIELD_ENGINEER': [
      "DASHBOARD", "FIELD_TASKS", "ATTENDANCE"
    ],
    'SALES_EXECUTIVE': [
      "DASHBOARD", "QUOTATIONS", "LEADS", "CLIENTS", "VAULT", "ATTENDANCE"
    ],
    'CLIENT': [
      "DASHBOARD", "QUOTATIONS", "INSPECTIONS", "VAULT"
    ]
  };

  const filteredNavigation = useMemo(() => {
    if (!user) return [];
    
    // 1. Try to get the dynamic DB role
    let roleName = user?.roles?.[0]?.role?.name;
    
    // 2. Fallback to legacy designation if DB role is missing
    if (!roleName) {
      const designation = (user?.designation || "").toUpperCase();
      if (designation.includes("HR")) roleName = "HR_MANAGER";
      else if (designation.includes("FIELD") || designation.includes("ENGINEER")) roleName = "FIELD_ENGINEER";
      else if (designation.includes("SALES")) roleName = "SALES_EXECUTIVE";
      else if (designation.includes("CLIENT")) roleName = "CLIENT";
      else roleName = "STAFF";
    }
    
    // 3. Admin override
    const isLegacyAdmin = user?.email === "admin@globalsafety.com" || user?.email === "amrvbloggers@gmail.com";
    const effectiveRole = isLegacyAdmin ? "SUPER_ADMIN" : roleName;

    // Extract database role permissions
    const userPermissions = new Set<string>();
    if (Array.isArray(user?.role_permissions)) {
      user.role_permissions.forEach((p: string) => {
        if (p) userPermissions.add(p);
      });
    } else if (user?.roles) {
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

    // Add individual worker custom allow overrides
    if (Array.isArray(user?.custom_permissions)) {
      user.custom_permissions.forEach((p: string) => {
        if (p) userPermissions.add(p);
      });
    }

    // Remove individual worker explicit deny overrides (deny takes precedence)
    if (Array.isArray(user?.denied_permissions)) {
      user.denied_permissions.forEach((p: string) => {
        if (p) userPermissions.delete(p);
      });
    }

    const hasPermissionForItem = (item: any) => {
      if (effectiveRole === "SUPER_ADMIN") {
        return item.module !== "FIELD_TASKS";
      }

      switch (item.name) {
        case "Overview":
          return effectiveRole === "CLIENT" || userPermissions.has("VIEW_DASHBOARD");
        case "Quotation Hub":
          return effectiveRole === "CLIENT" || userPermissions.has("VIEW_QUOTATIONS") || userPermissions.has("MANAGE_QUOTATIONS");
        case "Sales Pipeline":
          return userPermissions.has("VIEW_LEADS") || userPermissions.has("MANAGE_LEADS");
        case "Client Management":
          return userPermissions.has("VIEW_CLIENTS") || userPermissions.has("MANAGE_CLIENTS");
        case "Finance & Invoices":
        case "Accounting Hub":
          return userPermissions.has("VIEW_INVOICES") || userPermissions.has("MANAGE_INVOICES");
        case "Staff Directory":
          return userPermissions.has("VIEW_STAFF") || userPermissions.has("MANAGE_STAFF");
        case "Payroll Hub":
          return userPermissions.has("VIEW_PAYROLL") || userPermissions.has("MANAGE_PAYROLL");
        case "Attendance Hub":
          return effectiveRole !== "CLIENT";
        case "Site Inspections":
          return effectiveRole === "CLIENT" || userPermissions.has("VIEW_INSPECTIONS") || userPermissions.has("MANAGE_INSPECTIONS");
        case "Operations":
          return userPermissions.has("VIEW_PROJECTS") || userPermissions.has("MANAGE_PROJECTS");
        case "Compliance & Digital Vault":
        case "Digital Vault":
        case "Compliance":
          return userPermissions.has("READ_DOCUMENT") || userPermissions.has("VIEW_VAULT") || userPermissions.has("VIEW_DOCUMENTS") || userPermissions.has("VIEW_COMPLIANCE") || effectiveRole === "CLIENT";
        case "Inventory Ledger":
          return userPermissions.has("MANAGE_SYSTEM_SETTINGS") || userPermissions.has("VIEW_INSPECTIONS");
        case "Asset Registry":
          return userPermissions.has("MANAGE_SYSTEM_SETTINGS");
        case "Settings":
          return userPermissions.has("MANAGE_SYSTEM_SETTINGS") || userPermissions.has("MANAGE_ROLES");
        case "Field Task Board":
          return userPermissions.has("VIEW_FIELD_TASKS");
        default:
          return false;
      }
    };

    const allowed = allowedModulesForRole[effectiveRole] || [];
    const isPermissionsLoaded =
      Array.isArray(user?.roles) ||
      Array.isArray(user?.role_permissions) ||
      Array.isArray(user?.custom_permissions) ||
      Array.isArray(user?.denied_permissions);

    return navigation.filter(item => {
      if (item.module === "ALL") return true;

      if (effectiveRole === "SUPER_ADMIN") {
        if (item.module === "FIELD_TASKS") return false;
        return true;
      }

      // Strictly evaluate dynamic permissions if they are loaded in the user object
      if (isPermissionsLoaded) {
        return hasPermissionForItem(item);
      }

      // Fallback only if roles/permissions structure is not loaded/available yet
      return allowed.includes(item.module);
    });
  }, [user]);

  const groupedNav = useMemo(() => {
    const groups: { category: string; items: any[] }[] = [];
    const categoryOrder = [
      "MAIN",
      "SALES & CRM",
      "CLIENTS & OPERATIONS",
      "COMPLIANCE & VAULT",
      "FINANCE & ACCOUNTING",
      "ASSETS & INVENTORY",
      "HR & TEAM",
      "SYSTEM"
    ];

    categoryOrder.forEach(cat => {
      const items = filteredNavigation.filter((item: any) => item.category === cat);
      if (items.length > 0) {
        groups.push({ category: cat, items });
      }
    });
    return groups;
  }, [filteredNavigation]);

  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  // Redirect to login if token is missing (only after store hydration is complete)
  useEffect(() => {
    if (hydrated && !token) {
      router.push("/login");
    }
  }, [hydrated, token, router]);

  useEffect(() => {
    if (hydrated && token) {
      fetch(`${API_BASE_URL}/settings`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      .then(r => {
        if (r.status === 401) {
          logout();
          router.push("/login");
          return null;
        }
        return r.json();
      })
      .then(data => {
        if (data && data.company_name) setOrgName(data.company_name);
      })
      .catch(e => console.error(e));
    }
  }, [hydrated, token, logout, router]);

  // Keep individual worker custom permissions and role permissions synced in real-time
  useEffect(() => {
    if (hydrated && token) {
      fetch(`${API_BASE_URL}/users/me/permissions`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const latestUser = useAuthStore.getState().user;
        if (data && latestUser) {
          const nextRolePerms = Array.isArray(data.rolePermissions) ? data.rolePermissions : (latestUser.role_permissions || []);
          const nextCustomPerms = Array.isArray(data.customPermissions) ? data.customPermissions : [];
          const nextDeniedPerms = Array.isArray(data.deniedPermissions) ? data.deniedPermissions : [];

          const changed =
            JSON.stringify(latestUser.role_permissions || []) !== JSON.stringify(nextRolePerms) ||
            JSON.stringify(latestUser.custom_permissions || []) !== JSON.stringify(nextCustomPerms) ||
            JSON.stringify(latestUser.denied_permissions || []) !== JSON.stringify(nextDeniedPerms);

          if (changed) {
            useAuthStore.getState().setAuth(token, {
              ...latestUser,
              role_permissions: nextRolePerms,
              custom_permissions: nextCustomPerms,
              denied_permissions: nextDeniedPerms,
            });
          }
        }
      })
      .catch(() => {});
    }
  }, [hydrated, token]);

  // Close mobile menu when navigating
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      if (isMobileMenuOpen) {
        document.body.style.overflow = "hidden";
      } else {
        document.body.style.overflow = "";
      }
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.body.style.overflow = "";
      }
    };
  }, [isMobileMenuOpen]);

  // Global Client-side Route Guard to block manual URL entry for disabled modules
  useEffect(() => {
    if (!hydrated || !user || !pathname) return;

    // Skip verification for base overview path
    if (pathname === "/dashboard") return;

    // Find the defined navigation item that matches the current pathname
    const matchedNavItem = navigation.find(item => 
      pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href))
    );

    if (matchedNavItem) {
      // Check if this matched item exists in the filtered (allowed) navigation array
      const isAllowed = filteredNavigation.some(allowedItem => allowedItem.href === matchedNavItem.href);
      if (!isAllowed) {
        toast.error("Access Denied: You do not have permission to view this module.");
        router.push("/dashboard");
      }
    }
  }, [pathname, filteredNavigation, hydrated, user, router]);

  if (!hydrated || !token || !user) {
    return <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
    </div>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex overflow-hidden">
      {/* Desktop Sidebar (Hidden on Mobile) */}
      <aside className="hidden lg:flex w-64 border-r border-border bg-card flex-col backdrop-blur-xl shrink-0 shadow-xs">
        <div className="h-16 flex items-center px-6 border-b border-border gap-3">
          <Image src="/logo.webp" alt="Logo" width={32} height={32} className="rounded-lg" />
          <span className="font-bold text-lg tracking-tight truncate text-foreground">{orgName}</span>
        </div>
        
        <nav className="flex-1 px-4 py-4 space-y-4 overflow-y-auto scrollbar-hide">
          {groupedNav.map((group) => (
            <div key={group.category} className="space-y-1">
              {group.category !== "MAIN" && (
                <div className="px-3 pt-2 pb-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                  {group.category}
                </div>
              )}
              {group.items.map((item: any) => {
                const isActive = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));
                const isSuperAdmin = user?.email === "admin@globalsafety.com" || user?.roles?.[0]?.role?.name === "SUPER_ADMIN";
                
                if (isSuperAdmin && item.isHrGroup) {
                  if (item.module === "HR") {
                    const hrItems = group.items.filter((i: any) => i.isHrGroup);
                    const hasActiveChild = hrItems.some((i: any) => pathname.startsWith(i.href));
                    return (
                      <div key="hr-group" className="space-y-1 mt-1 mb-1">
                        <button 
                          onClick={() => setIsHrMenuOpen(!isHrMenuOpen)}
                          className={`flex items-center justify-between w-full px-3 py-2 rounded-xl text-sm font-bold transition-all ${hasActiveChild ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                        >
                          <span className="flex items-center gap-3">
                            <Users className="w-4 h-4" /> Employees
                          </span>
                          {isHrMenuOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </button>
                        {isHrMenuOpen && (
                          <div className="pl-4 ml-2 border-l-2 border-border space-y-1 mt-1">
                            {hrItems.map((child: any) => {
                              const childActive = pathname === child.href || pathname.startsWith(child.href);
                              return (
                                <Link
                                  key={child.name}
                                  href={child.href}
                                  className={`flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-bold transition-all ${childActive ? "bg-primary/10 text-primary ring-1 ring-primary/20" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                                >
                                  <child.icon className={`w-4 h-4 ${childActive ? "text-primary" : ""}`} />
                                  {child.name}
                                </Link>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return null;
                }

                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    className={`flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-bold transition-all ${
                      isActive 
                        ? "bg-primary/10 text-primary ring-1 ring-primary/20" 
                        : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    <item.icon className={`w-4 h-4 ${isActive ? "text-primary" : ""}`} />
                    {item.name}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-border">
          <button 
            onClick={() => {
              logout();
              window.location.href = "/login";
            }}
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl w-full text-sm font-bold text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-all"
          >
            <LogOut className="w-5 h-5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {isMobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] lg:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Mobile Sidebar (Drawer) */}
      <aside className={`fixed inset-y-0 left-0 w-72 bg-card border-r border-border z-[70] lg:hidden transform transition-transform duration-300 ease-out flex flex-col ${isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="h-16 flex items-center justify-between px-6 border-b border-border">
          <div className="flex items-center gap-3">
            <Image src="/logo.webp" alt="Logo" width={32} height={32} className="rounded-lg" />
            <span className="font-bold text-lg tracking-tight truncate text-foreground">{orgName}</span>
          </div>
          <button onClick={() => setIsMobileMenuOpen(false)} className="text-muted-foreground hover:text-foreground p-1">
            <X className="w-6 h-6" />
          </button>
        </div>
        
        <nav className="flex-1 px-4 py-4 space-y-4 overflow-y-auto">
          {groupedNav.map((group) => (
            <div key={group.category} className="space-y-1">
              {group.category !== "MAIN" && (
                <div className="px-4 pt-2 pb-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground/60">
                  {group.category}
                </div>
              )}
              {group.items.map((item: any) => {
                const isActive = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));
                const isSuperAdmin = user?.email === "admin@globalsafety.com" || user?.roles?.[0]?.role?.name === "SUPER_ADMIN";
                
                if (isSuperAdmin && item.isHrGroup) {
                  if (item.module === "HR") {
                    const hrItems = group.items.filter((i: any) => i.isHrGroup);
                    const hasActiveChild = hrItems.some((i: any) => pathname.startsWith(i.href));
                    return (
                      <div key="hr-group-mobile" className="space-y-1 mt-1 mb-1">
                        <button 
                          onClick={() => setIsHrMenuOpen(!isHrMenuOpen)}
                          className={`flex items-center justify-between w-full px-4 py-3.5 rounded-2xl text-base font-bold transition-all ${hasActiveChild ? "bg-primary/5 text-primary" : "text-muted-foreground hover:bg-accent/5"}`}
                        >
                          <span className="flex items-center gap-3">
                            <Users className="w-5 h-5" /> Employees
                          </span>
                          {isHrMenuOpen ? <ChevronDown className="w-5 h-5" /> : <ChevronRight className="w-5 h-5" />}
                        </button>
                        {isHrMenuOpen && (
                          <div className="pl-6 ml-2 border-l-2 border-border/50 space-y-1 mt-2">
                            {hrItems.map((child: any) => {
                              const childActive = pathname === child.href || pathname.startsWith(child.href);
                              return (
                                <Link
                                  key={child.name}
                                  href={child.href}
                                  onClick={() => setIsMobileMenuOpen(false)}
                                  className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all ${childActive ? "bg-primary/10 text-primary ring-1 ring-primary/20" : "text-muted-foreground hover:bg-accent/5"}`}
                                >
                                  <child.icon className={`w-4 h-4 ${childActive ? "text-primary" : ""}`} />
                                  {child.name}
                                </Link>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return null;
                }

                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    onClick={() => setIsMobileMenuOpen(false)}
                    className={`flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-bold transition-all ${
                      isActive 
                        ? "bg-primary/10 text-primary ring-1 ring-primary/20" 
                        : "text-muted-foreground hover:bg-accent/5 hover:text-foreground"
                    }`}
                  >
                    <item.icon className={`w-5 h-5 ${isActive ? "text-primary" : ""}`} />
                    {item.name}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-border">
          <button 
            onClick={() => {
              setIsMobileMenuOpen(false);
              logout();
              window.location.href = "/login";
            }}
            className="flex items-center gap-3 px-4 py-3 rounded-2xl w-full text-sm font-bold text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-all"
          >
            <LogOut className="w-5 h-5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-[100dvh] overflow-hidden relative min-w-0">
        <header className="sticky top-0 z-40 h-16 border-b border-border bg-card/80 flex items-center justify-between lg:justify-end px-4 lg:px-8 backdrop-blur-xl shrink-0">
          <button 
            onClick={() => setIsMobileMenuOpen(true)}
            className="lg:hidden p-2 text-muted-foreground hover:text-foreground hover:bg-accent/5 rounded-xl transition-all"
            aria-label="Open Navigation Menu"
          >
            <Menu className="w-6 h-6" />
          </button>

          <div className="flex items-center gap-4">
            <NotificationCenter />
            <ThemeToggle />
            <div className="hidden md:flex flex-col items-end mr-1">
              <div className="flex items-center gap-1.5">
                {(() => {
                  const style = getRoleBadgeStyle(user);
                  return (
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border shadow-sm ${style.badgeBg}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${style.dotColor} animate-pulse`} />
                      {getDisplayRole(user)}
                    </span>
                  );
                })()}
              </div>
              <span className="text-xs font-bold text-foreground/90 mt-0.5">
                {user?.name || user?.email || "User"}
              </span>
            </div>
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-500 cursor-pointer shadow-lg shadow-blue-500/20 border border-border/60 flex items-center justify-center text-white font-bold text-sm hover:scale-105 transition-all">
              {user?.name ? user.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase() : "U"}
            </div>
          </div>
        </header>
        
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 pb-16 sm:p-6 sm:pb-20 lg:p-10 lg:pb-24 relative scroll-smooth min-w-0">
          <div className="absolute top-0 right-0 w-[60%] h-[60%] bg-blue-600/5 blur-[140px] rounded-full pointer-events-none -z-10" />
          <div className="max-w-7xl mx-auto w-full min-w-0">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
