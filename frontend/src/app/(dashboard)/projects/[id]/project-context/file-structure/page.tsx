import { ContextDocLearner } from "../context-doc-learner";

export default function FileStructurePage() {
  return (
    <ContextDocLearner
      docKey="file-structure"
      title="File Structure"
      learnLabel="Learn File Structure"
      learningLabel="Learning file structure…"
      emptyHeading="Learn the file structure"
      emptyDescription="Let the AI project assistant scan this project to document its repository layout, folder conventions, and what each directory contains."
    />
  );
}
