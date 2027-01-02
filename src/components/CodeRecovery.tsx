import Dialog from "./Dialog";
import ReadOnlyDiff from "./ReadOnlyDiff";
import { filename } from "../lib/workspace";
import { confirmAction } from "./ToolLayout";
import type { CodeDraft } from "../lib/recovery";
import type { Dispatch, SetStateAction } from "react";
export default function CodeRecovery({ recoveredDrafts, recoveryReview, setRecoveryReview, setRecoveredDrafts, restoreDraft }: {
  recoveredDrafts: CodeDraft[]; recoveryReview: CodeDraft | null;
  setRecoveryReview: Dispatch<SetStateAction<CodeDraft | null>>;
  setRecoveredDrafts: Dispatch<SetStateAction<CodeDraft[]>>;
  restoreDraft: (draft: CodeDraft) => Promise<void>;
}) { return <>
      {!!recoveredDrafts.length && (
        <div className="recovery-banner" role="status">
          <strong>Recovered Code drafts</strong>
          <span>
            {recoveredDrafts.length} unsaved file(s) from the previous session.
            Review before restoring.
          </span>
          {recoveredDrafts.map((draft) => (
            <div key={draft.path}>
              <span title={draft.path}>{filename(draft.path)}</span>
              <button className="secondary-button compact"
                onClick={() => {
                  setRecoveryReview(draft);
                }}
              >
                Review
              </button>
              <button className="secondary-button compact" onClick={() => void restoreDraft(draft)}>Restore</button>
              <button className="secondary-button compact danger-outline"
                onClick={async () => {
                  if (
                    await confirmAction(
                      `Discard the recovery draft for ${filename(draft.path)}?`,
                    )
                  )
                    setRecoveredDrafts((previous) =>
                      previous.filter((item) => item.path !== draft.path),
                    );
                }}
              >
                Discard
              </button>
            </div>
          ))}
        </div>
      )}
      {recoveryReview && (
        <Dialog size="large" flush title="Review recovered draft" detail={`${filename(recoveryReview.path)} · Last saved on the left, recovered draft on the right`} closeLabel="Close recovery review" onClose={() => setRecoveryReview(null)} footer={<>
              <button className="secondary-button" onClick={() => setRecoveryReview(null)}>Cancel</button>
              <button className="primary-button"
                onClick={() => {
                  void restoreDraft(recoveryReview);
                  setRecoveryReview(null);
                }}
              >
                Restore recovered draft
              </button>
            </>}>
            <ReadOnlyDiff
              before={recoveryReview.saved}
              after={recoveryReview.text}
              path={recoveryReview.path}
            />
        </Dialog>
      )}
  </>;
}
