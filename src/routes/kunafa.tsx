import { createFileRoute } from "@tanstack/react-router";
import kunafaImg from "../assets/hero/Kunafa_hero_1.jpg";
import { ProductDetail } from "../components/ProductDetail";
import { useWebsiteMenu } from "../lib/liveMenu";

export const Route = createFileRoute("/kunafa")({
  head: () => ({
    meta: [
      { title: "Kunafa — Golden, Crisp, Warm | Mithara" },
      {
        name: "description",
        content:
          "Mithara's signature kunafa: shredded kataifi pastry with a warm cheese or cream center, finished with rose syrup and pistachios.",
      },
      { property: "og:title", content: "Kunafa | Mithara" },
      {
        property: "og:description",
        content: "Hand-pulled kataifi, melted center, rose syrup, pistachios.",
      },
    ],
  }),
  component: KunafaPage,
});

function KunafaPage() {
  const live = useWebsiteMenu("kunafa");
  return (
    <ProductDetail
      title="Kunafa"
      image={kunafaImg}
      focus="45% 50%"
      alt="A slice of Mithara kunafa being lifted from a speckled plate, with melted white cheese stretching out from golden crisp kataifi under crushed pistachios, beside brass lanterns and dates."
      subtitle="Golden. Crisp. Molten."
      description="Kunafa is our signature dessert. Threads of kataifi pastry, baked golden, hiding a warm center that pulls into long, glistening strands when you cut it."
      care="Best served warm. Heat 8–10 minutes at 150°C, or 30 seconds in the microwave. Refrigerate up to 3 days; freeze unbaked up to 1 month."
      menu={live.menu}
      menuDefaults={live.defaults}
      menuLoading={live.loading}
      menuEmpty={live.menu.length === 0}
      menuNotes={[
        "All Kunafa variations contain sugar syrup and Kesar strains.",
        "Customers with specific dietary restrictions or allergies should inform the chef or the outlet manager. While we take great care, our kitchen handles nuts, dairy, and gluten.",
        "Cross-contamination with other ingredients is possible.",
        "All sweets are handcrafted in small batches with seasonal ingredients. Natural variation in color or texture may occur.",
        "Our offerings are made with ritual care, honoring traditions of taste, touch, and time.",
      ]}
    />
  );
}
