import { ContextArticle } from "../context-article";
import { contextPages } from "../data";

export default function ThirdPartyLibrariesPage() {
  return <ContextArticle {...contextPages["third-party-libraries"]} />;
}
