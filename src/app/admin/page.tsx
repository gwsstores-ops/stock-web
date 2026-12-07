import Image from "next/image";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import AdminLogoutButton from "./AdminLogoutButton";

const tools = [
  {
    href: "/stock-check",
    label: "Stock Check",
    icon: "/icons/stock-check-icon.svg"
  },
  {
    href: "/cert-combine",
    label: "Cert Combine",
    icon: "/icons/cert-combine.svg"
  },
  {
    href: "/admin/cert-editor",
    label: "Cert Editor",
    icon: "/icons/cert-editor.svg"
  },
  {
    href: "/add-line",
    label: "Add Line",
    icon: "/icons/add-line-icon.svg"
  },
  {
    href: "/admin/bulk-add-stock",
    label: "Bulk Add Stock",
    icon: "/icons/stack.png"
  },
  {
    href: "/admin/bulk-clear",
    label: "Bulk Clear",
    icon: "/icons/bulk-clear-icon.svg"
  },
  {
    href: "/admin/floor-to-gws",
    label: "Floor To GWS",
    icon: "/icons/move_gws.png"
  },
  {
    href: "/admin/clean-locations",
    label: "Clean Locations",
    icon: "/icons/BAY.png"
  },
  {
    href: "/admin/containers",
    label: "Containers",
    icon: "/icons/container.png"
  },
  {
    href: "/admin/pdf-sorter",
    label: "PDF Sorter",
    icon: "/icons/pdf-sorter.svg"
  },
  {
    href: "/admin/doc-templates",
    label: "Doc Templates",
    icon: "/icons/doc-scanner.svg"
  },
  {
    href: "/admin/scan-settings",
    label: "Scan Settings",
    icon: "/icons/scan-settings.svg"
  }
];

export default function AdminPage() {
  return (
    <main className="page-shell">
      <AppHeader title="Admin">
        <AdminLogoutButton />
      </AppHeader>

      <section className="panel panel-flat">
        <div className="tool-grid">
          {tools.map((tool) => (
            <Link key={tool.href} href={tool.href} className="tool-tile">
              <span className="tool-tile-icon">
                <Image src={tool.icon} alt="" width={32} height={32} />
              </span>
              <span className="tool-tile-label">{tool.label}</span>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
