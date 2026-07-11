import { redirect } from "next/navigation";

export default async function ProjectContextPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/projects/${id}/project-context/file-structure`);
}
