import { PageView } from "../components/PageView";
import { useApp } from "../lib/app";

export default function PagePage() {
  const { params } = useApp();
  if (!params.id) return null;
  return <PageView key={params.id} id={params.id} focusTitle={params.new === "1"} />;
}
