import { 
  LayoutDashboard, Briefcase, Megaphone, Wrench, Settings, MousePointer2, FileText, Users, Package, MessageSquare, MessagesSquare, Building2, FileBadge, Image as ImageIcon, Paperclip, GitBranch,
  Home, Box, BarChart, Calendar, Bell, Shield, Mail, File, Folder, Link, Map, Phone, ShoppingCart, Tag, Target, Video, Zap, Activity, Book, Camera, Database, Globe, Heart, Key, Lock, Monitor, Printer, Search, Star, Truck, UserCircle, Grid, Menu, MoreHorizontal, CheckSquare, ClipboardList, PenTool, LayoutTemplate, PieChart, HardDrive, Wand2, ListTodo
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";

export type MenuLevel = 1 | 2 | 3;

export interface MenuDefinition {
  key: string;         // unique dot-notation key
  label: string;
  level: MenuLevel;    // 1=MAIN, 2=SUB, 3=RIGHT
  parentKey?: string;
  iconName?: string;   // string reference for DB storage
  href?: string;
  description?: string;
  sortOrder: number;
  isLocked?: boolean;
}

export const MENU_REGISTRY: MenuDefinition[] = [
  // === MAIN MENU (Level 1) ===
  { key: "dashboard",   label: "Dashboard",           level: 1, iconName: "LayoutDashboard", sortOrder: 1 },
  { key: "sales_ops",   label: "Sales & Operations",  level: 1, iconName: "Briefcase",       href: "/sale", sortOrder: 2 },
  { key: "marketing",   label: "Marketing & Growth",  level: 1, iconName: "Megaphone",       href: "/marketing", sortOrder: 3 },
  { key: "service",     label: "Service & Support",   level: 1, iconName: "Wrench",          href: "/maintenance", sortOrder: 4 },
  { key: "setting",     label: "Setting",             level: 1, iconName: "UserCircle",      sortOrder: 5 },
  { key: "system",      label: "System Settings",     level: 1, iconName: "Settings",        href: "/system", sortOrder: 99 },

  // === SUB-MENU (Level 2) ===
  { key: "crm_overview", label: "Dashboard", level: 2, parentKey: "dashboard", iconName: "LayoutDashboard", href: "/dashboard/overview", sortOrder: 1 },
  { key: "pipeline",    label: "Pipeline",     level: 2, parentKey: "sales_ops", iconName: "MousePointer2",   href: "/pipeline",   sortOrder: 1 },
  { key: "contact",     label: "Account",      level: 2, parentKey: "sales_ops", iconName: "Users",           href: "/contact",    sortOrder: 2 },
  { key: "product",     label: "Product",      level: 2, parentKey: "marketing", iconName: "Package",         href: "/product",    sortOrder: 4 },
  { key: "calendar",    label: "Calendar",     level: 2, parentKey: "sales_ops", iconName: "Calendar",       href: "/calendar",   sortOrder: 5 },
  { key: "export_plan", label: "Radar",        level: 2, parentKey: "sales_ops", iconName: "Globe",          href: "/radar",      sortOrder: 6 },

  // User Setting Sub-Menus
  { key: "setting.profile", label: "User Profile", level: 2, parentKey: "setting", iconName: "UserCircle", href: "/profile", sortOrder: 1 },

  // System Sub-Menus
  { key: "system.general",     label: "General",   level: 2, parentKey: "system", iconName: "HardDrive",       href: "/system/general",     sortOrder: 0 },
  { key: "system.structure",   label: "Menu Structure",      level: 2, parentKey: "system", iconName: "LayoutDashboard", href: "/system/structure",   sortOrder: 2 },
  { key: "system.permissions", label: "Menu Permissions",    level: 2, parentKey: "system", iconName: "Settings",        href: "/system/permissions", sortOrder: 3 },

  // === RIGHT-MENU (Level 3) ===
  // Dashboard
  { key: "dashboard.sale_summary",       label: "Sale Summary",       level: 3, parentKey: "crm_overview", iconName: "BarChart", sortOrder: 1 },
  { key: "dashboard.sale_tracking",      label: "Sale Tracking",      level: 3, parentKey: "crm_overview", iconName: "Target",   sortOrder: 2 },
  { key: "dashboard.annual_sale_report", label: "Annual Sale Report", level: 3, parentKey: "crm_overview", iconName: "FileText", sortOrder: 3 },

  // Pipeline
  { key: "pipeline.activity",    label: "Activity Log", level: 3, parentKey: "pipeline", iconName: "MessageSquare", sortOrder: 1, isLocked: false },
  { key: "pipeline.inbox",       label: "Inbox", description: "Account-level Gmail threads & customer replies", level: 3, parentKey: "pipeline", iconName: "Mail", sortOrder: 2, isLocked: false },
  { key: "pipeline.collaborate", label: "Collaborate",  level: 3, parentKey: "pipeline", iconName: "Users",         sortOrder: 3, isLocked: false },
  { key: "pipeline.information", label: "Sale Deal", description: "Sale Deal card & financials allowed", level: 3, parentKey: "pipeline", iconName: "Briefcase", sortOrder: 3 },
  { key: "pipeline.cardInfo",    label: "Account", description: "Shared account profile, contacts, deals & targets", level: 3, parentKey: "pipeline", iconName: "Building2", sortOrder: 4 },
  { key: "pipeline.progress",    label: "Progress", description: "Production & fulfillment flow checklist", level: 3, parentKey: "pipeline", iconName: "GitBranch", sortOrder: 5 },
  { key: "pipeline.teamChat",    label: "Team Chat", description: "Internal team chat (no score impact)", level: 3, parentKey: "pipeline", iconName: "MessagesSquare", sortOrder: 6 },
  { key: "pipeline.notes",       label: "To-Do",        level: 3, parentKey: "pipeline", iconName: "ListTodo",      sortOrder: 7, isLocked: false },
  { key: "pipeline.sharedMedia", label: "Shared Media", level: 3, parentKey: "pipeline", iconName: "Folder",       sortOrder: 8 },
  { key: "pipeline.summary",     label: "AI Summary",   level: 3, parentKey: "pipeline", iconName: "Bot",          sortOrder: 9 },
  { key: "pipeline.quotation",   label: "Quotation",    description: "AI Quick Quote, Quotation Builder & Account History", level: 3, parentKey: "pipeline", iconName: "FileText", sortOrder: 10 },

  // Contact
  { key: "contact.account",     label: "Account",      level: 3, parentKey: "contact",  iconName: "Building2",     sortOrder: 1, isLocked: true },
  { key: "contact.contact",     label: "Contact",      level: 3, parentKey: "contact",  iconName: "Users",         sortOrder: 2, isLocked: true },
  { key: "contact.projects",    label: "Projects",     level: 3, parentKey: "contact",  iconName: "Briefcase",     sortOrder: 3 },
  { key: "contact.sale_target", label: "Sale Target",  level: 3, parentKey: "contact",  iconName: "Target",        sortOrder: 4 },
  { key: "contact.email",       label: "Inbox",        level: 3, parentKey: "contact",  iconName: "Mail",          sortOrder: 5 },
  { key: "contact.ai_analysis", label: "Account AI Analysis", level: 3, parentKey: "contact", iconName: "Bot",     sortOrder: 6 },
  { key: "contact.sharedMedia", label: "Shared Media",        level: 3, parentKey: "contact", iconName: "Folder",  sortOrder: 7 },
];

export function getMenuByKey(key: string): MenuDefinition | undefined {
  return MENU_REGISTRY.find(m => m.key === key);
}

export function getMainMenus(): MenuDefinition[] {
  return MENU_REGISTRY.filter(m => m.level === 1).sort((a, b) => a.sortOrder - b.sortOrder);
}

export function getSubMenus(): MenuDefinition[] {
  return MENU_REGISTRY.filter(m => m.level === 2).sort((a, b) => a.sortOrder - b.sortOrder);
}

export function getRightMenus(parentKey: string): MenuDefinition[] {
  return MENU_REGISTRY.filter(m => m.level === 3 && m.parentKey === parentKey).sort((a, b) => a.sortOrder - b.sortOrder);
}

// Icon Mapping helper
export const IconMap: Record<string, React.ElementType> = {
  LayoutDashboard,
  Briefcase,
  Megaphone,
  Wrench,
  Settings,
  MousePointer2,
  FileText,
  Users,
  Package,
  MessageSquare,
  MessagesSquare,
  GitBranch,
  Building2,
  FileBadge,
  ImageIcon,
  Paperclip,
  Home,
  Box,
  BarChart,
  Calendar,
  Bell,
  Shield,
  Mail,
  File,
  Folder,
  Link,
  Map,
  Phone,
  ShoppingCart,
  Tag,
  Target,
  Video,
  Zap,
  Activity,
  Book,
  Camera,
  Database,
  Globe,
  Heart,
  Key,
  Lock,
  Monitor,
  Printer,
  Search,
  Star,
  Truck,
  UserCircle,
  Grid,
  Menu,
  MoreHorizontal,
  CheckSquare,
  ClipboardList,
  PenTool,
  LayoutTemplate,
  PieChart,
  HardDrive,
  Wand2,
  Bot: GeminiIcon,
  GeminiIcon,
  ListTodo,
  Sparkles: Wand2
};
