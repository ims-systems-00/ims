import { Navigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "@/shared/layout";
import { QuestionnairesPanel } from "../components/questionnaires-panel";
import { useGrowthCan } from "../hooks/use-growth-can";
import { GrowthPage } from "./growth-page";

/** Growth › Opportunities: the ALICE Growth feed on its own. */
export function OpportunitiesPage() {
  return <GrowthPage only="opportunities" />;
}

/** Growth › Buyer questionnaires: supplier forms from private buyers. */
export function BuyerQuestionnairesPage() {
  const can = useGrowthCan();
  if (!can("tender:read"))
    return <p className="text-sm text-muted-foreground">You do not have permission to view buyer questionnaires.</p>;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Buyer questionnaires"
        description="Supplier onboarding and assurance forms from private buyers, answered from the same evidence."
      />
      <QuestionnairesPanel canEdit={can("tender:create")} />
    </div>
  );
}

/** `/growth`: Won work first; old `?tab=` links land on their new page. */
export function GrowthHome() {
  const [params] = useSearchParams();
  const tab = params.get("tab");
  return <Navigate replace to={tab === "questionnaires" ? "/growth/questionnaires" : tab === "opportunities" ? "/growth/opportunities" : "/growth/won"} />;
}
