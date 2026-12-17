import { notify } from "@/shared/lib/toast";
import { getCourseCertificate, type LearnerChannel } from "../api/training";

/** Open the learner's course certificate in a new tab (opened first, so pop-up blockers allow it). */
export async function openCourseCertificate(channel: LearnerChannel, assignmentId: string): Promise<void> {
  const win = window.open("", "_blank");
  try {
    const file = await getCourseCertificate(channel, assignmentId);
    if (win) win.location.href = file.url;
    else window.location.assign(file.url);
  } catch (error) {
    win?.close();
    notify.fromError(error, "The certificate is not available");
  }
}
