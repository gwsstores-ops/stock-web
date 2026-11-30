import Image from "next/image";
import Link from "next/link";
import AppHeader from "@/components/AppHeader";

const tools = [
  {
    href: "/container-labels",
    label: "Container Labels",
    icon: "/icons/container.png"
  },
  {
    href: "/pallet-label",
    label: "Pallet Label",
    icon: "/icons/label-icon.svg"
  },
  {
    href: "/doc-scanner",
    label: "Doc Scanner",
    icon: "/icons/doc-scanner.svg"
  },
  {
    href: "/admin",
    label: "Admin",
    icon: "/icons/admin-icon.svg"
  }
];

export default function ToolsPage() {
  return (
    <main className="page-shell">
      <AppHeader title="Tools" />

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
