import {
  Calendar,
  Columns3,
  FileText,
  HelpCircle,
  Image,
  Images,
  LayoutDashboard,
  MessageSquare,
  Settings,
  Star,
  Users,
  Wrench,
  Euro,
  Boxes,
  ListOrdered,
  Wallet,
  Clapperboard,
} from "lucide-react";

export const crmNav = [
  { label: "Dashboard", href: "/admin", icon: LayoutDashboard },
  { label: "Leads", href: "/admin/leads", icon: MessageSquare },
  { label: "Calendar", href: "/admin/calendar", icon: Calendar },
  { label: "Kanban", href: "/admin/kanban", icon: Columns3 },
  { label: "Bookings", href: "/admin/bookings", icon: ListOrdered },
  { label: "Customers", href: "/admin/customers", icon: Users },
  { label: "Inventory", href: "/admin/inventory", icon: Boxes },
  { label: "Finances", href: "/admin/finances", icon: Wallet },
] as const;

export const contentNav = [
  { label: "Site Settings", href: "/admin/content/site-settings", icon: Settings },
  { label: "Services", href: "/admin/content/services", icon: Wrench },
  { label: "Pricing", href: "/admin/content/pricing", icon: Euro },
  { label: "Video Editor", href: "/admin/video-editor", icon: Clapperboard },
  { label: "Image Editor", href: "/admin/image-editor", icon: Images },
  { label: "Gallery", href: "/admin/gallery", icon: Image },
  { label: "Linked Photos", href: "/admin/gallery?view=linked", icon: Images },
  { label: "Testimonials", href: "/admin/content/testimonials", icon: Star },
  { label: "FAQ", href: "/admin/content/faqs", icon: HelpCircle },
  { label: "Page Copy", href: "/admin/content/page-copy", icon: FileText },
] as const;

export const settingsNav = [
  { label: "Google Drive", href: "/admin/settings/google-drive", icon: Settings },
  {
    label: "Google Calendar",
    href: "/admin/settings/google-calendar",
    icon: Calendar,
  },
] as const;
