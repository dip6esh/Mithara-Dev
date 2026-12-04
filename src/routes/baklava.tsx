import { createFileRoute } from "@tanstack/react-router";
import baklavaImg from "../assets/hero/Baklava_hero_1.jpg";
import { ProductDetail } from "../components/ProductDetail";
import { useWebsiteMenu } from "../lib/liveMenu";

export const Route = createFileRoute("/baklava")({
  head: () => ({
    meta: [
      { title: "Baklava — Forty Layers, Honey-Soaked | Mithara" },
      {
        name: "description",
        content:
          "Mithara's baklava: forty paper-thin layers of phyllo, brushed with butter and bathed in honey, crowned with pistachios or walnuts.",
      },
      { property: "og:title", content: "Baklava | Mithara" },
      { property: "og:description", content: "Forty layers. Honey syrup. Bronte pistachios." },
    ],
  }),
  component: BaklavaPage,
});

function BaklavaPage() {
  const live = useWebsiteMenu("baklava");
  return (
    <ProductDetail
      title="Baklava"
      image={baklavaImg}
      focus="100% 50%"
      alt="An open navy Mithara gift box with a starlit lid, holding a gold tray of assorted baklava squares, kataifi nests and rolls."
      subtitle="Layered. Honeyed. Patient."
      description="Our baklava is a study in patience. Forty paper-thin layers of phyllo, brushed with clarified butter, baked to a deep amber, then bathed in honey syrup the moment it leaves the oven."
      care="Keep at room temperature in a sealed tin lined with parchment for up to 2 weeks. Do not refrigerate. Freeze up to 2 months."
      menu={live.menu}
      menuDefaults={live.defaults}
      menuLoading={live.loading}
      menuEmpty={live.menu.length === 0}
      menuNotes={[
        "All Baklava variations contain sugar syrup and saffron strains.",
        "Customers with specific dietary restrictions or allergies should inform the chef or the outlet manager. While we take great care, our kitchen handles nuts, dairy, and gluten.",
        "Cross-contamination with other ingredients is possible.",
        "All sweets are handcrafted in small batches with seasonal ingredients. Natural variation in color or texture may occur.",
        "Our offerings are made with ritual care, honoring traditions of taste, touch, and time.",
      ]}
    />
  );
}
