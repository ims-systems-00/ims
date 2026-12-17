import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/shared/layout";
import { Button } from "@/shared/components/ui/button";
import { EmptyState } from "@/shared/components/empty-state";
import { PageLoader } from "@/shared/components/ims-loader";
import { QueryErrorState } from "@/shared/components/query-error-state";
import { ME_CHANNEL } from "../api/training";
import { CoursePlayer } from "../components/course-player";
import { MyCoursesSection } from "../components/my-courses-section";
import { useMyCoursesQuery } from "../hooks/use-training";

/**
 * "My training" at `/training/my`: the signed-in person's own assigned
 * courses, found through the training person linked to their account.
 */
export function MyTrainingPage() {
  const query = useMyCoursesQuery(ME_CHANNEL);
  const [openId, setOpenId] = useState<string | null>(null);
  const data = query.data;
  const playing = data?.assignments.find((a) => a.id === openId) ?? null;

  if (playing) {
    return (
      <div className="py-2">
        <CoursePlayer channel={ME_CHANNEL} assignment={playing} onExit={() => setOpenId(null)} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="My training"
        description={data?.person ? `Courses assigned to ${data.person.name}.` : "Your assigned courses."}
        actions={
          <Button asChild size="sm" variant="ghost">
            <Link to="/training">
              <ArrowLeft className="size-3.5" /> Training
            </Link>
          </Button>
        }
      />
      {query.isLoading ? (
        <PageLoader label="Loading your courses…" />
      ) : query.isError ? (
        <QueryErrorState
          what="your courses"
          error={query.error}
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      ) : !data?.person ? (
        <EmptyState
          title="No training profile linked"
          description="Your account isn't linked to anyone in the training matrix yet. Ask whoever manages training to link your account to your profile."
        />
      ) : (
        <div className="max-w-3xl">
          <MyCoursesSection
            assignments={data.assignments}
            onOpen={(a) => setOpenId(a.id)}
            evidenceHint="complete it with a certificate or by attending a session"
            channel={ME_CHANNEL}
          />
        </div>
      )}
    </div>
  );
}
