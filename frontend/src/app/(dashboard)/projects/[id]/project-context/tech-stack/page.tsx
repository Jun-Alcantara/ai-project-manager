import { ContextDocLearner } from "../context-doc-learner";

export default function TechStackPage() {
  return (
    <ContextDocLearner
      docKey="tech-stack"
      title="Tech Stack"
      learnLabel="Learn Tech Stack"
      learningLabel="Learning tech stack…"
      emptyHeading="Learn the tech stack"
      emptyDescription="Let the AI project assistant scan this project to discover the languages, frameworks, database, ORM, server requirements, and third-party libraries it uses."
    />
  );
}
