import { createFileRoute } from "@tanstack/react-router";
import { ArticlePage } from "@/components/article-page";
import { chooseDesignerArticle } from "@/lib/article-content";
import { articleHead } from "@/lib/articles";

export const Route = createFileRoute("/choose-author-website-designer")({
  staticData: { sitemap: true },
  head: () => articleHead(chooseDesignerArticle),
  component: ChooseDesignerArticle,
});

function ChooseDesignerArticle() {
  return <ArticlePage article={chooseDesignerArticle} />;
}
