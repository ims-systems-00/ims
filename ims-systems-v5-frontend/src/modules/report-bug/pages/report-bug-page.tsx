import { MessageSquare } from "lucide-react";
import { PageHeader } from "@/shared/layout";
import { notify } from "@/shared/lib/toast";
import { ReportBugForm } from "../components/report-bug-form";
import { useSubmitReportBugMutation } from "../hooks/use-report-bug";
import type { SubmitReportBugInput } from "../types";

/**
 * Sidebar → Contact Us (route stays /report-bug).
 * Emails support + sends a confirmation to the session user (no Jira).
 */
export function ReportBugPage() {
  const mutation = useSubmitReportBugMutation();

  async function handleSubmit(values: SubmitReportBugInput) {
    try {
      await mutation.mutateAsync(values);
      notify.success(
        "Thanks for getting in touch. The iMS Systems team will get back to you soon."
      );
    } catch (error) {
      notify.fromError(error, "Unable to send your message");
    }
  }

  return (
    <div className="mx-auto max-w-8xl space-y-5">
      <PageHeader
        title="Contact Us"
        description="Get in touch with the iMS Systems team: report a problem, ask a question, or suggest an improvement. We'll reply by email."
      />

      <section className="ims-panel overflow-hidden">
        <div className="ims-panel-header">
          <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <MessageSquare className="size-4 text-muted-foreground" aria-hidden />
            Send us a message
          </h2>
        </div>
        <div className="px-4 py-4">
          <ReportBugForm
            pending={mutation.isPending}
            onSubmit={handleSubmit}
          />
        </div>
      </section>
    </div>
  );
}
