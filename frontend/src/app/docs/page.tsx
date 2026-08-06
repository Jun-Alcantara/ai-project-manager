import { OverviewSection } from "@/components/docs/overview-section";
import { InstallSection } from "@/components/docs/install-section";
import { CommandsSection } from "@/components/docs/commands-section";
import { WorkflowSection } from "@/components/docs/workflow-section";
import { FaqSection } from "@/components/docs/faq-section";

export default function DocsPage() {
  return (
    <>
      <OverviewSection />
      <InstallSection />
      <CommandsSection />
      <WorkflowSection />
      <FaqSection />
    </>
  );
}
