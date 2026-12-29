import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { createFileRoute } from "@tanstack/react-router";
import { supabase } from "../../lib/supabase";
import { refreshDailyStock } from "../../lib/dailyStock";
import { productStockOf } from "../../lib/variantStock";
import { allergenLabel, allergenRows, rowsToNotes, type AllergenRow } from "../../lib/allergens";
import { parseAllergen } from "../../components/AllergenBadges";
import { useProductsRealtime } from "../../hooks/useAdminOrders";
import { cacheGet, cacheSet, hasCache, useCachedState } from "../../lib/adminCache";
import { Product, ProductCategory, ProductStatus, ProductVariant } from "../../lib/types";
import {
  UtensilsCrossed,
  Plus,
  Search,
  Edit2,
  Trash2,
  Copy,
  RefreshCw,
  Sparkles,
  GripVertical,
  ChevronDown,
  CheckCircle2,
  Ban,
  EyeOff,
  Pencil,
  X,
  Check,
  AlertTriangle,
  Flame,
  Star,
  ImageIcon,
  PackageCheck,
  PackageX,
  CircleDashed,
  IndianRupee,
  FileSpreadsheet,
  Upload,
  Loader2,
  Leaf,
  Camera,
  Cake,
  LayoutGrid,
  IceCream,
  Thermometer,
  Snowflake,
  Hourglass,
  Archive,
  Info,
  Save,
  Wheat,
  Weight,
  Sun,
  Salad,
  CakeSlice,
  PencilLine,
  SlidersHorizontal,
  Dot,
  FilePen,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Tip } from "../../components/admin/Tip";
import { CountUp } from "../../components/admin/CountUp";
import { ModalBackdrop } from "../../components/ModalBackdrop";
import { MenuImportDialog } from "../../components/admin/MenuImportDialog";
import { DeleteMenuItemDialog } from "../../components/admin/DeleteMenuItemDialog";
import { MenuCleanupDialog } from "../../components/admin/MenuCleanupDialog";
import { removeUnusedMenuImages, uploadMenuImage } from "../../lib/menuImages";
import { parsePricing } from "../../lib/enquiry";
import { priceLabelOf, variantIdOf } from "../../lib/menuCsv";
import { VariantEditor, blankVariant, checkVariants, newVariantKey, type EditVariant } from "../../components/admin/VariantEditor";

export const Route = createFileRoute("/admin/menu")({
  head: () => ({
    meta: [{ title: "Mithara Admin — Menu & Stock Control" }],
  }),
  component: AdminMenuPage,
});

const ALLERGEN_OPTIONS = [
  "dairy",
  "gluten",
  "nuts",
  "soy",
  "egg",
  "sesame",
  "spices",
  "peanuts",
  "fish",
  "shellfish",
  "mustard",
  "sulphites",
];

const CATEGORY_STYLE: Record<string, { label: string; grad: string }> = {
  kunafa: { label: "Kunafa", grad: "from-[#d39c54] via-[#c48b3f] to-[#8f5a17]" },
  baklava: { label: "Baklava", grad: "from-[#4a4370] via-[#3a3360] to-[#282345]" },
  gelato: { label: "Gelato", grad: "from-[#3a3360] via-[#2c2650] to-[#1c1733]" },
};

type StatusMeta = {
  label: string;
  desc: string;
  dot: string;
  text: string;
  tile: string;
  icon: React.ComponentType<{ className?: string }>;
};

const STATUS_META: Record<string, StatusMeta> = {
  active: { label: "Active", desc: "Visible & orderable", dot: "bg-emerald-500", text: "text-emerald-700", tile: "bg-emerald-500/12 text-emerald-600", icon: CheckCircle2 },
  sold_out: { label: "Sold out", desc: "Visible, not orderable", dot: "bg-rose-500", text: "text-rose-700", tile: "bg-rose-500/12 text-rose-600", icon: Ban },
  hidden: { label: "Hidden", desc: "Not shown on the website", dot: "bg-neutral-500", text: "text-neutral-300", tile: "bg-neutral-800/60 text-neutral-300", icon: EyeOff },
  draft: { label: "Draft", desc: "Still being prepared", dot: "bg-slate-400", text: "text-slate-600", tile: "bg-slate-500/12 text-slate-600", icon: Pencil },
};
const STATUS_ORDER: ProductStatus[] = ["active", "sold_out", "hidden", "draft"];

/** Status badge that opens a small menu. The menu is portalled to <body> so the card's overflow can't clip it. */
/** A field label with a small icon and, when it helps, an info mark with a hover tip instead of a line of helper text. */
function FieldLabel({ icon: Icon, children, hint }: { icon: LucideIcon; children: React.ReactNode; hint?: string }) {
  return (
    <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-neutral-300">
      <Icon className="h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
      {children}
      {hint && (
        <Tip text={hint} className="inline-flex">
          <Info className="h-3.5 w-3.5 text-neutral-600" aria-label="More info" />
        </Tip>
      )}
    </label>
  );
}

/** A row of icon buttons for a choice with a few fixed options (category, status). */
function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  label: string;
  options: Array<{ value: T; label: string; icon: LucideIcon; hint: string; on: string }>;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1.5">
      {options.map((o) => {
        const Icon = o.icon;
        const active = value === o.value;
        return (
          <Tip key={o.value} text={o.hint} className="block">
            <button
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.value)}
              className={`adm-no-lift flex w-full items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-medium transition-colors ${
                active ? o.on : "border-neutral-800 bg-neutral-950 text-neutral-400 hover:text-neutral-200"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{o.label}</span>
            </button>
          </Tip>
        );
      })}
    </div>
  );
}

type EditTab = "basics" | "prices" | "details" | "serving";
const INPUT_CLS =
  "w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-base text-neutral-200 sm:text-xs focus:outline-none focus:border-amber-500";

function StatusMenu({
  status,
  name,
  onChange,
}: {
  status: ProductStatus;
  name: string;
  onChange: (next: ProductStatus) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const meta = STATUS_META[status] ?? STATUS_META.draft;

  const toggle = () => {
    if (open) return setOpen(false);
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) {
      const width = 232;
      const height = 4 * 58 + 44;
      const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
      const top = r.bottom + 8 + height > window.innerHeight ? Math.max(8, r.top - height - 8) : r.bottom + 8;
      setPos({ left, top });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Status for ${name}: ${meta.label}. Change status`}
        className="adm-no-lift group/status inline-flex items-center gap-2 rounded-full bg-white/95 py-1 pr-1.5 pl-2.5 text-[11px] font-semibold text-[#1c1733] shadow-md shadow-black/10 ring-1 ring-black/5 backdrop-blur hover:shadow-lg"
      >
        <span className="relative flex h-2 w-2">
          {status === "active" && (
            <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${meta.dot}`} />
          )}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${meta.dot}`} />
        </span>
        <span className={meta.text}>{meta.label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 rounded-full text-[#6b6488] transition-transform duration-300 group-hover/status:text-[#1c1733] ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ left: pos.left, top: pos.top }}
            className="adm-modal fixed z-[80] w-[232px] rounded-2xl bg-white p-1.5 text-[#1c1733] shadow-2xl shadow-[#282345]/30 ring-1 ring-black/5"
          >
            <p className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold tracking-[0.16em] text-[#6b6488] uppercase">
              Set status
            </p>
            {STATUS_ORDER.map((key) => {
              const m = STATUS_META[key];
              const Icon = m.icon;
              const current = key === status;
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  onClick={() => {
                    setOpen(false);
                    if (!current) onChange(key);
                  }}
                  className={`adm-no-lift flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors ${
                    current ? "bg-[#f5f3fa]" : "hover:bg-[#f5f3fa]"
                  }`}
                >
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${m.tile}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold">{m.label}</span>
                    <span className="block text-[11px] text-[#6b6488]">{m.desc}</span>
                  </span>
                  {current && <Check className="h-4 w-4 shrink-0 text-[#a8691d]" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}

const DIETARY_SUGGESTIONS = ["Vegetarian", "Eggless", "Vegan", "Gluten-free", "Contains alcohol"];
const INGREDIENT_SUGGESTIONS = ["Flour", "Sugar", "Milk", "Cream", "Butter", "Pistachios", "Saffron", "Lemon"];

/** "nuts, dairy" -> ["nuts", "dairy"]; nothing typed -> null. */
const csvList = (v: string): string[] | null => {
  const a = v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  return a.length ? a : null;
};
const cleanList = (list?: string[] | null) =>
  Array.from(new Set((list ?? []).map((x) => x.trim()).filter(Boolean)));
const cleanText = (v?: string | null) => (v && v.trim() ? v.trim() : null);

const isMissingColumnError = (err: any) =>
  err?.code === "PGRST204" ||
  err?.code === "42703" ||
  /column .* (does not exist|of relation)|could not find the .* column|schema cache/i.test(err?.message ?? "");

/** Chip-style list input: type a value and press Enter or comma. Backspace on empty removes the last chip. */
function TagInput({
  value,
  onChange,
  placeholder,
  suggestions = [],
  label,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  suggestions?: string[];
  label: string;
}) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const parts = raw.split(",").map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    parts.forEach((part) => {
      if (!next.some((x) => x.toLowerCase() === part.toLowerCase())) next.push(part);
    });
    onChange(next);
    setDraft("");
  };
  const remaining = suggestions.filter((sg) => !value.some((x) => x.toLowerCase() === sg.toLowerCase()));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-neutral-800 bg-neutral-950 p-2 focus-within:border-amber-500">
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-lg border border-neutral-700 bg-neutral-800/60 py-1 pr-1 pl-2.5 text-xs font-medium text-neutral-200"
          >
            {tag}
            <button
              type="button"
              aria-label={`Remove ${tag}`}
              onClick={() => onChange(value.filter((x) => x !== tag))}
              className="adm-no-lift flex h-5 w-5 items-center justify-center rounded-md text-amber-300/70 hover:bg-amber-500/20 hover:text-amber-100"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          aria-label={label}
          value={draft}
          onChange={(e) => {
            const v = e.target.value;
            if (v.includes(",")) add(v);
            else setDraft(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(draft);
            } else if (e.key === "Backspace" && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => add(draft)}
          placeholder={value.length ? "Add another…" : placeholder}
          className="min-w-[8rem] flex-1 bg-transparent p-1 text-base text-neutral-200 placeholder:text-neutral-500 focus:outline-none sm:text-xs"
        />
      </div>
      {remaining.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {remaining.map((sg) => (
            <button
              key={sg}
              type="button"
              onClick={() => onChange([...value, sg])}
              className="adm-no-lift rounded-lg border border-dashed border-neutral-700 px-2 py-0.5 text-[11px] text-neutral-400 hover:border-amber-500/50 hover:text-amber-300"
            >
              + {sg}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const isUsableImage = (url?: string | null) =>
  !!url && (url.startsWith("http") || url.startsWith("/") || url.startsWith("data:"));


function CardImage({ product }: { product: Product }) {
  const [failed, setFailed] = useState(false);
  const cat = CATEGORY_STYLE[product.category] ?? CATEGORY_STYLE.kunafa;
  if (isUsableImage(product.image_url) && !failed) {
    return (
      <img
        src={product.image_url!}
        alt={product.name}
        loading="lazy"
        onError={() => setFailed(true)}
        draggable={false}
        className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-110"
      />
    );
  }
  return (
    <div className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-gradient-to-br ${cat.grad}`}>
      <div className="bg-pattern absolute inset-0 opacity-70" aria-hidden />
      {/* The item points at a photo, but the file is not there (for example it was deleted in Supabase Storage). */}
      {isUsableImage(product.image_url) && failed && (
        <span
          className="absolute bottom-2 left-2 z-10 rounded-full bg-rose-600/90 px-2.5 py-1 text-[10px] font-semibold text-white"
          title="This item still points at a photo that no longer exists. Open Edit and use Remove photo, or upload a new one."
        >
          Photo missing
        </span>
      )}
      <span className="relative font-serif text-6xl font-bold text-white/90 transition-transform duration-700 group-hover:scale-125 group-hover:rotate-6">
        {product.name.charAt(0).toUpperCase()}
      </span>
    </div>
  );
}

function SummaryTile({
  icon: Icon,
  label,
  value,
  tone,
  index,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  tone: string;
  index: number;
}) {
  return (
    <div
      style={{ ["--i" as string]: index }}
      className="adm-card adm-item flex items-center gap-3 overflow-hidden rounded-2xl border border-border bg-card p-4 shadow-sm"
    >
      <div className={`adm-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tone}`}>
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <p className="font-serif text-2xl leading-none font-semibold text-foreground">
          <CountUp value={value} />
        </p>
        <p className="mt-1 truncate text-xs font-medium text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function CardSkeleton() {
  return (
    <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-sm">
      <div className="adm-skeleton h-44" />
      <div className="space-y-3 p-5">
        <div className="adm-skeleton h-5 w-2/3 rounded-lg" />
        <div className="adm-skeleton h-3 w-full rounded-lg" />
        <div className="adm-skeleton h-3 w-4/5 rounded-lg" />
        <div className="adm-skeleton mt-4 h-12 w-full rounded-xl" />
      </div>
    </div>
  );
}

function AdminMenuPage() {
  const [products, setProducts] = useCachedState<Product[]>("admin:menu:products", []);
  /** Every pack size with its own daily stock (database update 040). Empty until loaded. */
  const [stockVariants, setStockVariants] = useCachedState<ProductVariant[]>("admin:menu:stock-variants", []);
  const stockOf = (p: Product) => productStockOf(p, stockVariants);
  const [isLoading, setIsLoading] = useState(() => !hasCache("admin:menu:products"));
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editTab, setEditTab] = useState<EditTab>("basics");
  // The form as it was when the window finished opening, to tell whether anything was changed.
  const initialForm = useRef<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [newAllergen, setNewAllergen] = useState("");

  // Structured price list (source of truth for checkout totals)
  const [showImport, setShowImport] = useState(false);
  const [showCleanup, setShowCleanup] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  // Photos the item had when the form was opened. After saving, any that are no longer used are removed from storage.
  const [originalPhotos, setOriginalPhotos] = useState<string[]>([]);
  // Variants (pack sizes etc.) of the item being edited: each with its own price and photo.
  const [editVariants, setEditVariants] = useState<EditVariant[]>([]);
  const [editVariantsLoading, setEditVariantsLoading] = useState(false);
  const [originalVariantIds, setOriginalVariantIds] = useState<string[]>([]);
  const [photoUploading, setPhotoUploading] = useState(false);
  useEffect(() => {
    if (isModalOpen) setEditTab("basics");
    else initialForm.current = null;
  }, [isModalOpen]);
  useEffect(() => {
    // Remember the form once it has finished loading, so "Unsaved changes" only shows after a real edit.
    if (isModalOpen && editingProduct && !editVariantsLoading && initialForm.current === null) {
      initialForm.current = JSON.stringify([editingProduct, editVariants]);
    }
  }, [isModalOpen, editingProduct, editVariants, editVariantsLoading]);
  const [showPrices, setShowPrices] = useState(false);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [variantsLoading, setVariantsLoading] = useState(false);
  const [variantsSaving, setVariantsSaving] = useState(false);

  const fetchProducts = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      await refreshDailyStock(); // a new day starts with full stock
      // Items and each pack size's stock are fetched together (they used to be one after the other).
      const [{ data, error }, vr] = await Promise.all([
        supabase
          .from("products")
          .select("*")
          .neq("status", "deleted")
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true }),
        (async () => {
          // Stock is kept per pack size. If database update 040 has not been run, the stock columns are missing and the
          // item's own old numbers are shown instead.
          const cols = "id, product_id, category, item_name, variant_id, label, is_available, sort_order";
          let r = await supabase.from("product_variants").select(`${cols}, daily_stock, stock_remaining, stock_reset_at, low_stock_alert_at`);
          if (r.error) r = await supabase.from("product_variants").select(cols);
          return r;
        })(),
      ]);

      if (error) throw error;
      setProducts(data || []);
      setStockVariants((vr.data ?? []) as unknown as ProductVariant[]);
    } catch (err: any) {
      console.error(err);
      toast.error("Failed to load products");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchProducts(hasCache("admin:menu:products"));
  }, []);

  // Stock changes the moment an order is placed (or the menu is edited elsewhere): show it without a refresh.
  useProductsRealtime(() => fetchProducts(true));

  const openPrices = async () => {
    setShowPrices(true);
    setVariantsLoading(true);
    try {
      const { data, error } = await supabase
        .from("product_variants")
        .select("*")
        .order("category", { ascending: true })
        .order("item_name", { ascending: true })
        .order("sort_order", { ascending: true });
      if (error) throw error;
      setVariants(data || []);
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || "Failed to load prices");
      setVariants([]);
    } finally {
      setVariantsLoading(false);
    }
  };

  const savePrices = async () => {
    setVariantsSaving(true);
    try {
      for (const v of variants) {
        const { error } = await supabase
          .from("product_variants")
          .update({
            price_inr: Math.max(0, Math.round(Number(v.price_inr) || 0)),
            is_available: v.is_available,
            updated_at: new Date().toISOString(),
          })
          .eq("id", v.id);
        if (error) throw error;
      }
      toast.success("Prices saved — checkout will use these amounts.");
      setShowPrices(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save prices");
    } finally {
      setVariantsSaving(false);
    }
  };

  const groupedVariants = useMemo(() => {
    const map = new Map<string, ProductVariant[]>();
    variants.forEach((v) => {
      const list = map.get(v.category) ?? [];
      list.push(v);
      map.set(v.category, list);
    });
    return Array.from(map.entries());
  }, [variants]);

  const handleOpenAdd = () => {
    setNewAllergen("");
    setEditingProduct({
      category: "kunafa",
      name: "",
      slug: "",
      description: "",
      price_label: "₹ 550/-",
      status: "active",
      allergens: ["dairy", "gluten"],
      ingredients: [],
      dietary: ["Vegetarian", "Eggless"],
      topping: "",
      weight: "",
      allergen_notes: "",
      temperature: "",
      shelf_life: "",
      storage: "",
      image_alt: "",
      daily_stock: null,
      stock_remaining: null,
      sort_order: products.length + 1,
      is_available: true,
      is_featured: false,
    });
    setEditVariants([blankVariant({ price: "550" })]);
    setOriginalVariantIds([]);
    setOriginalPhotos([]);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (p: Product) => {
    setNewAllergen("");
    setEditingProduct({ ...p });
    setEditVariants([]);
    setOriginalVariantIds([]);
    setOriginalPhotos(p.image_url ? [p.image_url] : []);
    setIsModalOpen(true);
    void loadEditVariants(p);
  };

  /** Loads the saved variants of an item for the form. An old item with no saved prices is read from its price text. */
  const loadEditVariants = async (p: Product) => {
    setEditVariantsLoading(true);
    try {
      const { data, error } = await supabase.from("product_variants").select("*").ilike("category", p.category);
      if (error) throw error;
      const mine = ((data ?? []) as ProductVariant[])
        .filter((v) => v.item_name.toLowerCase() === p.name.toLowerCase())
        .sort((a, b) => a.sort_order - b.sort_order);
      if (mine.length > 0) {
        setOriginalVariantIds(mine.map((v) => v.id));
        setOriginalPhotos((cur) => [...cur, ...(mine.map((v) => v.image_url).filter(Boolean) as string[])]);
        setEditVariants(
          mine.map((v) => ({
            key: newVariantKey(),
            id: v.id,
            variantId: v.variant_id,
            label: (v.label ?? "").trim() || (v.variant_id === "std" ? "" : v.variant_id),
            price: String(v.price_inr),
            image_url: v.image_url ?? "",
            is_available: v.is_available,
            quantity_label: v.quantity_label ?? "",
            weight: v.weight ?? "",
            ingredients: (v.ingredients ?? []).join(", "),
            allergens: (v.allergens ?? []).join(", "),
            allergen_notes: v.allergen_notes ?? "",
            daily_stock: v.daily_stock === null || v.daily_stock === undefined ? "" : String(v.daily_stock),
            low_stock_alert_at: v.low_stock_alert_at === null || v.low_stock_alert_at === undefined ? "" : String(v.low_stock_alert_at),
            saved_daily_stock: v.daily_stock === null || v.daily_stock === undefined ? "" : String(v.daily_stock),
          })),
        );
      } else {
        const parsed = parsePricing(p.price_label || "");
        setEditVariants(
          parsed.options.map((o) =>
            blankVariant({
              label: o.id === "std" ? "" : o.label,
              price: o.amount !== null ? String(Math.round(o.amount)) : "",
              // An old item that has no saved sizes yet: carry its single stock number over to the size(s).
              daily_stock: p.daily_stock === null || p.daily_stock === undefined ? "" : String(p.daily_stock),
              low_stock_alert_at: p.low_stock_alert_at === null || p.low_stock_alert_at === undefined ? "" : String(p.low_stock_alert_at),
            }),
          ),
        );
      }
    } catch (err: any) {
      toast.error(err?.message || "Could not load this item's prices");
      setEditVariants([blankVariant()]);
    } finally {
      setEditVariantsLoading(false);
    }
  };

  const handleDuplicate = async (p: Product) => {
    try {
      const newSlug = `${p.slug}-copy-${Date.now().toString().slice(-4)}`;
      // Two items never share a name, and never share a photo file: the copy starts without a photo.
      const taken = new Set(products.filter((x) => x.category === p.category).map((x) => x.name.trim().toLowerCase()));
      let copyName = `${p.name} (Copy)`;
      for (let n = 2; taken.has(copyName.toLowerCase()); n++) copyName = `${p.name} (Copy ${n})`;
      const core = {
        slug: newSlug,
        category: p.category,
        name: copyName,
        description: p.description,
        image_url: null,
        price_label: p.price_label,
        is_available: p.is_available,
        is_featured: false,
        sort_order: (p.sort_order || 0) + 1,
        allergens: p.allergens,
        status: "draft",
      };
      const details = {
        ingredients: p.ingredients ?? [],
        topping: p.topping ?? null,
        weight: p.weight ?? null,
        allergen_notes: p.allergen_notes ?? null,
        dietary: p.dietary ?? [],
        temperature: p.temperature ?? null,
        shelf_life: p.shelf_life ?? null,
        storage: p.storage ?? null,
        image_alt: null,
      };
      let { error } = await supabase.from("products").insert({ ...core, ...details });
      if (error && isMissingColumnError(error)) {
        ({ error } = await supabase.from("products").insert(core)); // DB not migrated yet
      }

      if (error) throw error;
      // The copy needs its own price rows to be orderable once it is made active.
      const { data: srcVariants } = await supabase.from("product_variants").select("*").ilike("category", p.category);
      const copies = ((srcVariants ?? []) as ProductVariant[])
        .filter((v) => v.item_name.toLowerCase() === p.name.toLowerCase())
        .map((v) => ({
          category: v.category,
          item_name: copyName,
          variant_id: v.variant_id,
          label: v.label,
          price_inr: v.price_inr,
          is_available: v.is_available,
          sort_order: v.sort_order,
          image_url: null,
          image_alt: null,
          quantity_label: v.quantity_label ?? null,
          weight: v.weight ?? null,
          ingredients: v.ingredients ?? null,
          allergens: v.allergens ?? null,
          allergen_notes: v.allergen_notes ?? null,
        }));
      if (copies.length > 0) {
        // Each copied size keeps its own daily stock, full again for the new item (database update 040).
        const stockOfCopy = ((srcVariants ?? []) as ProductVariant[])
          .filter((v) => v.item_name.toLowerCase() === p.name.toLowerCase())
          .map((v) => ({
            daily_stock: v.daily_stock ?? null,
            stock_remaining: v.daily_stock ?? null,
            low_stock_alert_at: v.low_stock_alert_at ?? null,
          }));
        let { error: cErr } = await supabase.from("product_variants").insert(copies.map((c, i) => ({ ...c, ...stockOfCopy[i] })));
        if (cErr && isMissingColumnError(cErr)) ({ error: cErr } = await supabase.from("product_variants").insert(copies));
        if (cErr && isMissingColumnError(cErr)) {
          ({ error: cErr } = await supabase.from("product_variants").insert(copies.map(({ image_url, image_alt, quantity_label, weight, ingredients, allergens, allergen_notes, ...rest }) => rest)));
        }
        if (cErr) toast.warning("Copied, but its prices could not be copied: " + cErr.message);
      }
      toast.success(`Duplicated "${p.name}" as "${copyName}" (draft). Add its own photo.`);
      fetchProducts();
    } catch (err: any) {
      toast.error(err.message || "Failed to duplicate item");
    }
  };

  /** Delete opens a confirm box that shows what will go; the delete itself removes the item and its photos for good. */
  const handleSoftDelete = (p: Product) => setDeleteTarget(p);

  const handleQuickStatusChange = async (p: Product, newStatus: ProductStatus) => {
    try {
      const { error } = await supabase
        .from("products")
        .update({
          status: newStatus,
          is_available: newStatus === "active",
          updated_at: new Date().toISOString(),
        })
        .eq("id", p.id);

      if (error) throw error;
      toast.success(`${p.name} marked as ${newStatus.replace(/_/g, " ")}`);
      fetchProducts();
    } catch (err: any) {
      toast.error(err.message || "Failed to update status");
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct?.name || !editingProduct?.category) {
      toast.error("Please enter item name and category");
      return;
    }

    const nameKey = editingProduct.name.trim().toLowerCase();
    const clash = products.find(
      (p) => p.id !== editingProduct.id && p.category === editingProduct.category && p.name.trim().toLowerCase() === nameKey,
    );
    if (clash) {
      toast.error(`There is already an item called "${clash.name}" in ${clash.category}. Edit that one, or choose a different name.`);
      return;
    }

    const variantProblem = checkVariants(editVariants);
    if (variantProblem) {
      toast.error(variantProblem);
      return;
    }
    const savedOptions = editVariants.map((r) => ({
      label: r.label.trim(),
      priceInr: Number(r.price),
      available: r.is_available,
    }));

    setIsSaving(true);
    try {
      const slug =
        editingProduct.slug?.trim() ||
        editingProduct.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "");

      const payload = {
        name: editingProduct.name.trim(),
        slug,
        category: editingProduct.category,
        description: editingProduct.description || null,
        price_label: priceLabelOf(savedOptions.filter((o) => o.available)),
        image_url: editingProduct.image_url || null,
        status: editingProduct.status || "active",
        is_available: editingProduct.status === "active",
        is_featured: Boolean(editingProduct.is_featured),
        sort_order: Number(editingProduct.sort_order) || 0,
        allergens: editingProduct.allergens || [],
        updated_at: new Date().toISOString(),
      };
      // Website detail fields (migration 004).
      const details = {
        ingredients: cleanList(editingProduct.ingredients),
        topping: cleanText(editingProduct.topping),
        weight: cleanText(editingProduct.weight),
        allergen_notes: cleanText(editingProduct.allergen_notes),
        dietary: cleanList(editingProduct.dietary),
        temperature: cleanText(editingProduct.temperature),
        shelf_life: cleanText(editingProduct.shelf_life),
        storage: cleanText(editingProduct.storage),
        image_alt: cleanText(editingProduct.image_alt),
      };

      const write = (body: Record<string, unknown>) =>
        editingProduct.id
          ? supabase.from("products").update(body).eq("id", editingProduct.id)
          : supabase.from("products").insert(body);

      let { error } = await write({ ...payload, ...details });
      if (error && isMissingColumnError(error)) {
        // The database hasn't had migration 004 applied yet: still save the core fields so nothing is lost.
        ({ error } = await write(payload));
        if (!error) {
          toast.warning(
            "Saved, but ingredients, topping and weight were skipped. Ask your developer to run update 004."
          );
        }
      }
      if (error) throw error;
      // Prices and photos of each variant: these rows are what checkout charges from.
      {
        const now = new Date().toISOString();
        const cat = payload.category.charAt(0).toUpperCase() + payload.category.slice(1);
        let productId = editingProduct.id;
        if (!productId) {
          const { data: created } = await supabase.from("products").select("id").eq("slug", slug).maybeSingle();
          productId = created?.id;
        }
        const single = editVariants.length === 1;
        const rows = editVariants.map((r, i) => ({
          id: r.id,
          // This size's own daily stock. Orders lower stock_remaining all day, so saving other changes (name, price,
          // photo...) must not put sold portions back: it only refills when the limit itself was edited (or a new size).
          stock: (() => {
            const t = r.daily_stock.trim();
            const limit = t === "" ? null : Number(t);
            const a = r.low_stock_alert_at.trim();
            const body: Record<string, unknown> = {
              daily_stock: limit,
              low_stock_alert_at: limit !== null && a !== "" ? Number(a) : null,
            };
            if (r.saved_daily_stock === undefined || r.saved_daily_stock !== t) {
              body.stock_remaining = limit;
              body.stock_reset_at = limit === null ? null : now;
            }
            return body;
          })(),
          body: {
            product_id: productId ?? null,
            category: cat,
            item_name: payload.name,
            variant_id: single ? (r.variantId ?? "std") : variantIdOf(r.label),
            label: r.label.trim() || null,
            price_inr: Number(r.price),
            is_available: r.is_available,
            sort_order: i,
            updated_at: now,
          } as Record<string, unknown>,
          image_url: r.image_url.trim() || null,
          // This variant's own details (only for items with several variants; empty = the item's own value).
          details: single
            ? { quantity_label: null, weight: null, ingredients: null, allergens: null, allergen_notes: null }
            : {
                quantity_label: r.quantity_label.trim() || null,
                weight: r.weight.trim() || null,
                ingredients: csvList(r.ingredients),
                allergens: csvList(r.allergens)?.map((a) => a.toLowerCase()) ?? null,
                allergen_notes: r.allergen_notes.trim() || null,
              },
        }));
        const keptIds = new Set(rows.map((r) => r.id).filter(Boolean) as string[]);
        const removed = originalVariantIds.filter((id) => !keptIds.has(id));
        if (removed.length > 0) {
          const { error: dErr } = await supabase.from("product_variants").delete().in("id", removed);
          if (dErr) throw dErr;
        }
        let imagesSkipped = false;
        let detailsSkipped = false;
        let stockSkipped = false;
        for (const r of rows) {
          const withImage = { ...r.body, image_url: r.image_url };
          const run = (body: Record<string, unknown>) =>
            r.id ? supabase.from("product_variants").update(body).eq("id", r.id) : supabase.from("product_variants").insert(body);
          let { error: vErr } = await run({ ...withImage, ...r.details, ...r.stock });
          if (vErr && isMissingColumnError(vErr)) {
            // Database update 040 is not applied yet: keep everything else, skip this size's stock.
            stockSkipped = stockSkipped || r.stock.daily_stock !== null;
            ({ error: vErr } = await run({ ...withImage, ...r.details }));
          }
          if (vErr && isMissingColumnError(vErr)) {
            // Migration 034 is not applied yet: keep the price and photo, skip the details.
            detailsSkipped = detailsSkipped || Object.values(r.details).some((v) => v !== null);
            ({ error: vErr } = await run(withImage));
          }
          if (vErr && isMissingColumnError(vErr)) {
            imagesSkipped = imagesSkipped || !!r.image_url;
            ({ error: vErr } = await run(r.body)); // migration 031 is not applied yet: keep the price, skip the photo
          }
          if (vErr) throw vErr;
        }
        if (stockSkipped) toast.warning("Saved, but the daily stock of each size was skipped. Ask your developer to run update 040.");
        if (imagesSkipped) toast.warning("Saved, but size photos were skipped. Ask your developer to run update 031.");
        if (detailsSkipped) toast.warning("Saved, but size details were skipped. Ask your developer to run update 034.");
        // Photos this item no longer uses (replaced, removed, or belonging to a removed variant) leave storage too.
        const keepUrls = new Set<string>([payload.image_url, ...rows.map((r) => r.image_url)].filter((u): u is string => !!u));
        const orphaned = originalPhotos.filter((u) => !keepUrls.has(u));
        if (orphaned.length > 0) void removeUnusedMenuImages(orphaned).catch(() => undefined);
      }
      toast.success(`${editingProduct.id ? "Updated" : "Created"} "${payload.name}"`);

      setIsModalOpen(false);
      setEditingProduct(null);
      fetchProducts();
    } catch (err: any) {
      toast.error(/products_one_per_name_idx/.test(err?.message ?? "") ? "An item with this name already exists in this category." : err.message || "Failed to save product");
    } finally {
      setIsSaving(false);
    }
  };

  const filteredProducts = products.filter((p) => {
    if (categoryFilter !== "all" && p.category !== categoryFilter) return false;
    if (statusFilter !== "all" && p.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      if (!p.name.toLowerCase().includes(q) && !p.slug.toLowerCase().includes(q))
        return false;
    }
    return true;
  });

  // ───────── Drag-and-drop ordering ─────────
  // While dragging, `dragOrder` holds the live order of the visible cards. On drop it is merged back
  // into the full menu (so filtered views reorder correctly) and saved as sequential sort_order values.
  const [dragId, setDragId] = useState<string | null>(null);
  // Card size, remembered on this computer. Small cards fit many more on screen, which makes reordering easier.
  const [compact, setCompact] = useState(() => typeof window !== "undefined" && window.localStorage.getItem("mithara-menu-view") === "small");
  const changeView = (small: boolean) => {
    setCompact(small);
    window.localStorage.setItem("mithara-menu-view", small ? "small" : "large");
  };
  const gridCols = compact ? "grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6" : "grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4";
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const orderRef = useRef<string[]>([]);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const pointerRef = useRef({ x: 0, y: 0 });
  const prevRects = useRef(new Map<string, { x: number; y: number }>());
  const [entered, setEntered] = useState(false);

  const productsRef = useRef<Product[]>(products);
  productsRef.current = products;
  const filteredIdsRef = useRef<string[]>([]);
  filteredIdsRef.current = filteredProducts.map((p) => p.id);

  // Entrance animations should play once on load, not replay each time a card moves in the DOM.
  useEffect(() => {
    if (isLoading || products.length === 0 || entered) return;
    const t = setTimeout(() => setEntered(true), 1500);
    return () => clearTimeout(t);
  }, [isLoading, products.length, entered]);

  // The DOM order never changes while dragging: cards are shifted between fixed slots with transforms,
  // which keeps hit-testing stable and lets CSS transitions retarget smoothly mid-motion.
  const displayProducts = filteredProducts;
  const slotsRef = useRef<{ x: number; y: number; w: number; h: number }[]>([]);
  const skipFlipRef = useRef(false);
  const [settling, setSettling] = useState(false);
  const displayKey = displayProducts.map((p) => p.id).join(",");

  // FLIP: when the order changes, glide every card from its old spot to its new one.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const g = grid.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const skip = skipFlipRef.current; // right after a drop the cards are already where they belong
    skipFlipRef.current = false;
    cardRefs.current.forEach((el, id) => {
      const r = el.getBoundingClientRect();
      const pos = { x: r.left - g.left, y: r.top - g.top };
      next.set(id, pos);
      const prev = prevRects.current.get(id);
      if (!reduce && !skip && prev && (Math.abs(prev.x - pos.x) > 1 || Math.abs(prev.y - pos.y) > 1)) {
        el.animate(
          [{ transform: `translate(${prev.x - pos.x}px, ${prev.y - pos.y}px)` }, { transform: "none" }],
          { duration: 320, easing: "cubic-bezier(.2,.7,.2,1)" }
        );
      }
    });
    prevRects.current = next;
  }, [displayKey, compact]);

  const persistOrder = async (visibleOrder: string[]) => {
    const current = productsRef.current;
    const fullIds = current.map((p) => p.id);
    const visible = new Set(visibleOrder);
    const slots = fullIds.flatMap((id, i) => (visible.has(id) ? [i] : []));
    const merged = fullIds.slice();
    slots.forEach((slot, i) => {
      merged[slot] = visibleOrder[i];
    });
    if (merged.every((id, i) => id === fullIds[i])) return;

    const byId = new Map<string, Product>(current.map((p) => [p.id, p] as [string, Product]));
    const reordered: Product[] = merged.map((id, i) => ({ ...byId.get(id)!, sort_order: i + 1 }));
    const changed = reordered.filter((p) => byId.get(p.id)!.sort_order !== p.sort_order);
    setProducts(reordered); // optimistic
    try {
      const results = await Promise.all(
        changed.map((p) =>
          supabase
            .from("products")
            .update({ sort_order: p.sort_order, updated_at: new Date().toISOString() })
            .eq("id", p.id)
        )
      );
      const failed = results.find((r) => r.error);
      if (failed?.error) throw failed.error;
      toast.success("Menu order saved");
    } catch (err: any) {
      toast.error(err.message || "Could not save the new order");
      fetchProducts();
    }
  };
  const persistRef = useRef(persistOrder);
  persistRef.current = persistOrder;

  // Press anywhere on a card (except its buttons / status menu) and drag.
  //  • mouse & pen: the drag starts after the pointer moves a few pixels, so plain clicks still work
  //  • touch: press and hold briefly; moving sooner than that is treated as a normal scroll
  const dragStartRef = useRef({ x: 0, y: 0, sx: 0, sy: 0 });
  const armDrag = (e: React.PointerEvent, p: Product) => {
    if (dragId) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, select, input, textarea, a, label, option")) return;

    const isTouch = e.pointerType === "touch";
    // Touch: dragging starts only from the grip handle (it has touch-action: none, so the browser
    // never claims the gesture for scrolling). The rest of the card keeps scrolling the page normally.
    if (isTouch && !(e.target as HTMLElement).closest("[data-drag-handle]")) return;

    const sx = e.clientX;
    const sy = e.clientY;
    let latest = { x: sx, y: sy };
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
    };
    const begin = () => {
      cleanup();
      const el = cardRefs.current.get(p.id);
      if (!el) return;
      pointerRef.current = latest;
      dragStartRef.current = { x: latest.x, y: latest.y, sx: window.scrollX, sy: window.scrollY };
      orderRef.current = filteredIdsRef.current.slice();
      // Freeze the layout: measure every slot once, with any running glide animation settled.
      cardRefs.current.forEach((c) => c.getAnimations?.().forEach((a) => a.finish()));
      const gr = gridRef.current?.getBoundingClientRect();
      slotsRef.current = orderRef.current.map((id) => {
        const cr = cardRefs.current.get(id)!.getBoundingClientRect();
        return { x: cr.left - (gr?.left ?? 0), y: cr.top - (gr?.top ?? 0), w: cr.width, h: cr.height };
      });
      setDragOrder(orderRef.current);
      setDragId(p.id);
      if (isTouch) navigator.vibrate?.(12);
    };
    function move(ev: PointerEvent) {
      latest = { x: ev.clientX, y: ev.clientY };
      const dist = Math.hypot(latest.x - sx, latest.y - sy);
      if (!isTouch && dist > 6) begin();
    }

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
    if (isTouch) begin();
  };

  // Keyboard: focus a card, then Shift + arrow keys move it one place.
  const nudge = (p: Product, delta: number) => {
    const ids = filteredIdsRef.current;
    const from = ids.indexOf(p.id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = ids.slice();
    next.splice(from, 1);
    next.splice(to, 0, p.id);
    persistRef.current(next);
  };

  useEffect(() => {
    if (!dragId) return;
    let raf = 0;
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";

    // The card itself follows the pointer (scroll-aware, so it stays under the cursor while the page auto-scrolls).
    const place = () => {
      const el = cardRefs.current.get(dragId);
      if (!el) return;
      const st = dragStartRef.current;
      const dx = pointerRef.current.x - st.x + (window.scrollX - st.sx);
      const dy = pointerRef.current.y - st.y + (window.scrollY - st.sy);
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    };
    // Once a touch-drag has begun, stop the page from scrolling under the finger.
    const onTouchMove = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
    };
    window.addEventListener("touchmove", onTouchMove, { passive: false });

    const onMove = (e: PointerEvent) => {
      if (closing) return;
      pointerRef.current = { x: e.clientX, y: e.clientY };
      place();
    };
    let closing = false;
    const finish = (commit: boolean) => {
      if (closing) return;
      closing = true;
      cancelAnimationFrame(raf);
      const final = orderRef.current;
      const el = cardRefs.current.get(dragId);
      let finalized = false;
      let anim: Animation | undefined;
      const done = () => {
        if (finalized) return;
        finalized = true;
        anim?.cancel();
        if (el) el.style.transform = "";
        skipFlipRef.current = commit;
        if (commit) {
          // Drop the transforms and reorder the DOM in the same frame, with no transform transition in between.
          setSettling(true);
          requestAnimationFrame(() => requestAnimationFrame(() => setSettling(false)));
        }
        setDragId(null);
        setDragOrder(null);
        if (commit) persistRef.current(final);
      };
      // Glide the card into its slot (or back where it came from on cancel) before finishing.
      const origIdx = filteredIdsRef.current.indexOf(dragId);
      const from = slotsRef.current[origIdx];
      const to = slotsRef.current[commit ? final.indexOf(dragId) : origIdx];
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (el && from && to && !reduce) {
        const a = el.animate(
          [
            { transform: el.style.transform || "none" },
            { transform: `translate3d(${to.x - from.x}px, ${to.y - from.y}px, 0)` },
          ],
          { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" }
        );
        anim = a;
        a.onfinish = done;
      } else {
        done();
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
    };

    const loop = () => {
      const { x, y } = pointerRef.current;
      place();
      // Auto-scroll near the top/bottom edge
      const edge = 110;
      if (y < edge) window.scrollBy(0, -Math.ceil(((edge - y) / edge) * 22));
      else if (y > window.innerHeight - edge) window.scrollBy(0, Math.ceil(((y - (window.innerHeight - edge)) / edge) * 22));

      // Which fixed slot is the pointer over? Only the central part of a slot counts, so the order
      // doesn't flicker when the pointer sits near an edge or in the gap between cards.
      const gr = gridRef.current?.getBoundingClientRect();
      if (gr) {
        const px = x - gr.left;
        const py = y - gr.top;
        const slot = slotsRef.current.findIndex(
          (r) =>
            px >= r.x + r.w * 0.2 && px <= r.x + r.w * 0.8 && py >= r.y + r.h * 0.2 && py <= r.y + r.h * 0.8
        );
        const order = orderRef.current;
        if (slot >= 0 && slot !== order.indexOf(dragId)) {
          const next = order.filter((id) => id !== dragId);
          next.splice(slot, 0, dragId);
          orderRef.current = next;
          setDragOrder(next);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("touchmove", onTouchMove);
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragId]);

  const count = (fn: (p: Product) => boolean) => products.filter(fn).length;
  const categoryTabs = [
    { value: "all", label: "All", n: products.length },
    { value: "kunafa", label: "Kunafa", n: count((p) => p.category === "kunafa") },
    { value: "baklava", label: "Baklava", n: count((p) => p.category === "baklava") },
    { value: "gelato", label: "Gelato", n: count((p) => p.category === "gelato") },
  ];
  const statusChips = [
    { value: "all", label: "Any status" },
    { value: "active", label: "Active" },
    { value: "sold_out", label: "Sold out" },
    { value: "hidden", label: "Hidden" },
    { value: "draft", label: "Draft" },
  ];

  return (
    <>
      <div className="adm-stagger space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-serif text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">
              Menu & Stock Control
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => fetchProducts()}
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-full border border-neutral-800 bg-neutral-900 px-4 py-2 text-xs font-medium text-neutral-300 shadow-sm hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-2 rounded-full border border-neutral-800 bg-neutral-900 px-4 py-2 text-xs font-medium text-neutral-300 shadow-sm hover:border-[#d39c54]/50 hover:text-amber-300"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Import / Export</span>
            </button>
            <button
              onClick={() => setShowCleanup(true)}
              className="inline-flex items-center gap-2 rounded-full border border-neutral-800 bg-neutral-900 px-4 py-2 text-xs font-medium text-neutral-300 shadow-sm hover:border-amber-500/40 hover:text-amber-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clean up</span>
            </button>
            <button
              onClick={openPrices}
              className="inline-flex items-center gap-2 rounded-full border border-neutral-800 bg-neutral-900 px-4 py-2 text-xs font-medium text-neutral-300 shadow-sm hover:border-[#d39c54]/50 hover:text-amber-300"
            >
              <IndianRupee className="h-3.5 w-3.5" />
              <span>Prices</span>
            </button>
            <button
              onClick={handleOpenAdd}
              className="group inline-flex items-center gap-2 rounded-full bg-[#282345] px-5 py-2 text-xs font-semibold text-white shadow-md shadow-[#282345]/25 hover:-translate-y-0.5 hover:bg-[#1c1733] hover:shadow-lg hover:shadow-[#282345]/35"
            >
              <Plus className="h-4 w-4 text-[#ebb976] transition-transform duration-300 group-hover:rotate-90" />
              <span>Add New Delicacy</span>
            </button>
          </div>
        </div>

        {/* Summary */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryTile index={0} icon={UtensilsCrossed} label="Total delicacies" value={products.length} tone="bg-[#282345]/8 text-[#282345]" />
          <SummaryTile index={1} icon={PackageCheck} label="Live on website" value={count((p) => p.status === "active")} tone="bg-emerald-500/10 text-emerald-600" />
          <SummaryTile index={2} icon={PackageX} label="Sold out" value={count((p) => p.status === "sold_out" || stockOf(p).level === "out")} tone="bg-rose-500/10 text-rose-500" />
          <SummaryTile index={3} icon={CircleDashed} label="Hidden or draft" value={count((p) => p.status === "hidden" || p.status === "draft")} tone="bg-[#d39c54]/15 text-[#a8691d]" />
        </div>

        {/* Filters */}
        <div className="space-y-3 rounded-2xl border border-neutral-800 bg-neutral-900 p-4 shadow-sm">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative lg:max-w-sm lg:flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-neutral-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search delicacies by name or slug..."
                className="w-full rounded-full border border-neutral-800 bg-neutral-950 py-2.5 pr-10 pl-10 text-xs text-neutral-200 placeholder-neutral-600 focus:outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="adm-no-lift absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1 rounded-full bg-neutral-950 p-1">
              {categoryTabs.map((t) => (
                <button
                  key={t.value}
                  onClick={() => setCategoryFilter(t.value)}
                  className={`adm-no-lift inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all duration-300 ${
                    categoryFilter === t.value
                      ? "bg-[#282345] text-white shadow-md shadow-[#282345]/25"
                      : "text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
                  }`}
                >
                  {t.label}
                  <span
                    className={`rounded-full px-1.5 py-px text-[10px] ${
                      categoryFilter === t.value ? "bg-white/20 text-white" : "bg-neutral-800 text-neutral-400"
                    }`}
                  >
                    {t.n}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {statusChips.map((c) => (
              <button
                key={c.value}
                onClick={() => setStatusFilter(c.value)}
                className={`adm-no-lift rounded-full border px-3 py-1 text-[11px] font-semibold transition-all duration-200 ${
                  statusFilter === c.value
                    ? "border-[#d39c54] bg-[#d39c54]/15 text-amber-300"
                    : "border-neutral-800 text-neutral-400 hover:border-neutral-700 hover:text-neutral-200"
                }`}
              >
                {c.label}
              </button>
            ))}
            <div role="group" aria-label="View" className="ml-auto flex rounded-full border border-neutral-800 p-0.5">
              {([["Large cards", false], ["Small cards", true]] as const).map(([label, small]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => changeView(small)}
                  aria-pressed={compact === small}
                  className={`adm-no-lift rounded-full px-3 py-1 text-[11px] font-semibold ${compact === small ? "bg-[#282345] text-white" : "text-neutral-400 hover:text-neutral-200"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="flex items-center gap-1.5 text-[11px] text-neutral-500">
              <GripVertical className="h-3.5 w-3.5 text-neutral-500" />
              Drag any card to reorder (on phones: drag the grip handle) · order shows on the website
              <span className="mx-1 text-neutral-700">|</span>
              Showing {filteredProducts.length} of {products.length}
            </span>
          </div>
        </div>

        {/* Product cards */}
        {isLoading && products.length === 0 ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-neutral-700 bg-neutral-900 py-16 text-center">
            <div className="adm-float flex h-14 w-14 items-center justify-center rounded-2xl bg-[#d39c54]/15">
              <UtensilsCrossed className="h-7 w-7 text-neutral-500" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-neutral-100">No delicacies match</h3>
            <p className="mt-1 max-w-xs text-xs text-neutral-400">
              Try a different search or filter, or add a new item to the menu.
            </p>
            <button
              onClick={() => {
                setSearchQuery("");
                setCategoryFilter("all");
                setStatusFilter("all");
              }}
              className="mt-5 rounded-full border border-neutral-700 px-4 py-2 text-xs font-semibold text-neutral-200 hover:border-amber-500/50 hover:text-amber-300"
            >
              Clear all filters
            </button>
          </div>
        ) : (
          <div
            ref={gridRef}
            className={`relative grid ${gridCols} ${
              dragId ? "[&_*]:!cursor-grabbing [&_.adm-card]:pointer-events-none" : ""
            }`}
          >
            {/* Dashed marker showing where the card will land */}
            {dragId && dragOrder && slotsRef.current[dragOrder.indexOf(dragId)] && (
              <div
                aria-hidden
                className="pointer-events-none absolute rounded-3xl border-2 border-dashed border-[#d39c54]/70 bg-[#d39c54]/10 transition-[left,top] duration-300 ease-out"
                style={{
                  left: slotsRef.current[dragOrder.indexOf(dragId)].x,
                  top: slotsRef.current[dragOrder.indexOf(dragId)].y,
                  width: slotsRef.current[dragOrder.indexOf(dragId)].w,
                  height: slotsRef.current[dragOrder.indexOf(dragId)].h,
                }}
              />
            )}
            {displayProducts.map((p, idx) => {
              const stock = stockOf(p);
              const cat = CATEGORY_STYLE[p.category] ?? CATEGORY_STYLE.kunafa;
              const isDragging = dragId === p.id;
              const dimmed = p.status === "hidden" || p.status === "draft";

              return (
                <article
                  key={p.id}
                  ref={(el) => {
                    if (el) cardRefs.current.set(p.id, el);
                    else cardRefs.current.delete(p.id);
                  }}
                  style={{
                    ["--i" as string]: idx,
                    ...(dragOrder && slotsRef.current.length && !isDragging
                      ? (() => {
                          const to = slotsRef.current[dragOrder.indexOf(p.id)];
                          const from = slotsRef.current[idx];
                          return to && from
                            ? { transform: `translate3d(${to.x - from.x}px, ${to.y - from.y}px, 0)` }
                            : {};
                        })()
                      : {}),
                    transition: isDragging
                      ? "scale .25s cubic-bezier(.2,.8,.2,1), rotate .25s cubic-bezier(.2,.8,.2,1), box-shadow .25s, border-color .2s"
                      : dragId
                        ? "transform .34s cubic-bezier(.2,.8,.2,1)"
                        : settling
                          ? "transform 0s, box-shadow .25s, border-color .25s, scale .25s, rotate .25s"
                          : undefined,
                  }}
                  onPointerDown={(e) => armDrag(e, p)}
                  onDragStart={(e) => e.preventDefault()}
                  onContextMenu={(e) => {
                    if (dragId) e.preventDefault();
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget || !e.shiftKey) return;
                    if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                      e.preventDefault();
                      nudge(p, -1);
                    } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                      e.preventDefault();
                      nudge(p, 1);
                    }
                  }}
                  tabIndex={0}
                  aria-label={`${p.name}. Drag to reorder, or press Shift and an arrow key.`}
                  className={`adm-card ${entered ? "" : "adm-item"} group flex cursor-grab select-none [-webkit-touch-callout:none] [&_a]:cursor-pointer [&_button]:cursor-pointer flex-col overflow-hidden rounded-3xl border bg-neutral-900 shadow-sm ${
                    isDragging
                      ? "z-40 scale-[1.03] rotate-[1.5deg] !border-[#d39c54] shadow-2xl shadow-[#282345]/40 ring-4 ring-[#d39c54]/20"
                      : "border-neutral-800"
                  }`}
                >
                  {/* Photo */}
                  <div className={`relative overflow-hidden ${compact ? "h-28" : "h-44"}`}>
                    <div className={`h-full w-full transition-[filter,opacity] duration-500 ${dimmed ? "opacity-60 saturate-50" : p.status === "sold_out" ? "saturate-[.35]" : ""}`}>
                      <CardImage product={p} />
                    </div>
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1c1733]/75 via-transparent to-[#1c1733]/25" />

                    {/* Touch drag handle (phones / tablets only) */}
                    <div
                      data-drag-handle
                      role="button"
                      aria-label={`Drag ${p.name} to reorder`}
                      className="absolute bottom-3 right-3 z-10 hidden h-11 w-11 touch-none items-center justify-center rounded-full bg-white/95 text-[#282345] shadow-lg ring-1 ring-black/10 select-none pointer-coarse:flex"
                    >
                      <GripVertical className="pointer-events-none h-5 w-5" />
                    </div>

                    {/* Category + featured */}
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span className={`${compact ? "hidden" : ""} rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#282345] uppercase shadow-sm backdrop-blur`}>
                        {cat.label}
                      </span>
                      {p.is_featured && (
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#d39c54] text-white shadow-sm" title="Featured">
                          <Star className="h-3 w-3 fill-current" />
                        </span>
                      )}
                    </div>

                    {/* Status (quick change) */}
                    <div className="absolute top-3 right-3">
                      <StatusMenu
                        status={p.status}
                        name={p.name}
                        onChange={(next) => handleQuickStatusChange(p, next)}
                      />
                    </div>

                    {/* Price */}
                    <div className="absolute bottom-3 left-3">
                      <span className="rounded-full bg-[#1c1733]/70 px-3 py-1 font-mono text-xs font-bold text-[#ebb976] backdrop-blur-md">
                        {p.price_label || "—"}
                      </span>
                    </div>
                  </div>

                  {/* Body */}
                  <div className={`flex flex-1 flex-col ${compact ? "p-3" : "p-5"}`}>
                    <h3 title={p.name} className={`truncate font-serif ${compact ? "text-sm" : "text-lg"} font-semibold text-neutral-100 transition-colors duration-300 group-hover:text-amber-300`}>
                      {p.name}
                    </h3>
                    {compact && (stock.level === "out" || stock.level === "low") && (
                      <p className="mt-1 text-[11px] font-semibold text-rose-400">{stock.level === "out" ? "Out of stock" : "Running low"}</p>
                    )}
                    <p className={`${compact ? "hidden" : ""} mt-1 line-clamp-2 min-h-[2.25rem] text-xs leading-relaxed text-neutral-400`}>
                      {p.description || "No description provided."}
                    </p>

                    {!compact && p.allergens && p.allergens.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1">
                        {p.allergens.slice(0, 4).map((a) => (
                          <span
                            key={a}
                            className="rounded-full border border-neutral-800 bg-neutral-950 px-2 py-0.5 text-[10px] font-medium text-neutral-400 capitalize transition-colors group-hover:border-[#d39c54]/30"
                          >
                            {a}
                          </span>
                        ))}
                        {p.allergens.length > 4 && (
                          <span className="rounded-full bg-neutral-950 px-2 py-0.5 text-[10px] font-medium text-neutral-500">
                            +{p.allergens.length - 4}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Stock box. Same height on every card, so a row of cards always lines up: one meter for a
                        single-price item, a compact two-column grid when sizes have their own limits. */}
                    {!compact && (() => {
                      const barOf = (level: string) => (level === "out" ? "bg-rose-500" : level === "low" ? "bg-[#d39c54]" : "bg-emerald-500");
                      const grid = stock.totalSizes > 1 && stock.sizes.length > 0;
                      const shown = stock.sizes.slice(0, 4);
                      const hiddenSizes = stock.sizes.length - shown.length;
                      const unlimitedSizes = stock.totalSizes - stock.sizes.length;
                      const one = stock.sizes[0];
                      const caption =
                        stock.level === "low" || stock.level === "out"
                          ? null
                          : hiddenSizes > 0
                            ? `+${hiddenSizes} more size${hiddenSizes > 1 ? "s" : ""} with a limit`
                            : grid && unlimitedSizes > 0
                              ? `${unlimitedSizes} other size${unlimitedSizes > 1 ? "s" : ""} unlimited`
                              : grid || one
                                ? "Refills every day"
                                : "No daily limit";
                      return (
                        <div className="mt-4 flex h-[8rem] flex-col justify-between rounded-2xl bg-neutral-950 p-3">
                          <div className="flex items-baseline justify-between gap-2 text-[11px]">
                            <span className="font-medium text-neutral-400">{grid ? "Daily stock · by size" : "Daily stock"}</span>
                            {!grid &&
                              (!one ? (
                                <span className="font-semibold text-neutral-300">Unlimited</span>
                              ) : one.level === "out" ? (
                                <span className="font-bold text-rose-400">Out of stock</span>
                              ) : (
                                <span className="font-semibold text-neutral-200">
                                  <span className={one.level === "low" ? "text-neutral-400" : "text-emerald-500"}>{one.left}</span>
                                  <span className="text-neutral-500"> / {one.limit} left</span>
                                </span>
                              ))}
                          </div>

                          {grid ? (
                            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                              {shown.map((sz) => (
                                <div key={sz.id} className="min-w-0">
                                  <div className="flex items-baseline justify-between gap-1 text-[11px]">
                                    <span className="min-w-0 truncate font-medium text-neutral-400">{sz.label || "Regular"}</span>
                                    {sz.level === "out" ? (
                                      <span className="shrink-0 font-bold text-rose-400">Out</span>
                                    ) : (
                                      <span className="shrink-0 font-semibold tabular-nums text-neutral-200">
                                        <span className={sz.level === "low" ? "text-neutral-400" : "text-emerald-500"}>{sz.left}</span>
                                        <span className="text-neutral-500">/{sz.limit}</span>
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-800">
                                    <div
                                      style={{ width: `${Math.max(sz.pct, sz.level === "out" ? 0 : 4)}%`, ["--i" as string]: idx }}
                                      className={`${entered ? "" : "adm-fill"} h-full rounded-full ${barOf(sz.level)}`}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="h-2 overflow-hidden rounded-full bg-neutral-800">
                              <div
                                style={{ width: `${!one ? 100 : Math.max(one.pct, one.level === "out" ? 0 : 4)}%`, ["--i" as string]: idx }}
                                className={`${entered ? "" : "adm-fill"} h-full rounded-full ${!one ? "bg-neutral-700" : barOf(one.level)}`}
                              />
                            </div>
                          )}

                          <p className="flex min-h-[14px] items-center gap-1 text-[10px] font-medium text-neutral-500">
                            {caption ?? (
                              <>
                                <Flame className="h-3 w-3 text-[#d39c54]" />
                                <span className="text-neutral-400">{stock.level === "out" ? "Some sizes are out" : "Running low"}</span>
                              </>
                            )}
                          </p>
                        </div>
                      );
                    })()}

                    {/* Actions */}
                    <div className={`mt-auto flex items-center ${compact ? "gap-1 pt-2" : "gap-2 pt-4"}`}>
                      <button
                        onClick={() => handleOpenEdit(p)}
                        className="adm-no-lift group/edit flex flex-1 items-center justify-center gap-2 rounded-full bg-[#282345] py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#1c1733] hover:shadow-md hover:shadow-[#282345]/30"
                      >
                        <Edit2 className="h-3.5 w-3.5 transition-transform duration-300 group-hover/edit:-rotate-12 group-hover/edit:scale-110" />
                        Edit
                      </button>
                      <button
                        onClick={() => handleDuplicate(p)}
                        title="Duplicate delicacy"
                        aria-label="Duplicate delicacy"
                        className="adm-no-lift rounded-full border border-neutral-800 p-2.5 text-neutral-400 hover:border-amber-500/50 hover:bg-[#d39c54]/10 hover:text-amber-300"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleSoftDelete(p)}
                        title="Delete item"
                        aria-label="Delete item"
                        className="adm-no-lift rounded-full border border-neutral-800 p-2.5 text-neutral-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Structured Prices Modal */}
        {showPrices && (
          <ModalBackdrop onClose={() => setShowPrices(false)}>
            <div className="adm-modal relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-200 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-serif text-xl font-bold text-neutral-100">Prices</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPrices(false)}
                  aria-label="Close"
                  className="-mr-2 -mt-1 shrink-0 rounded-lg p-2 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {variantsLoading ? (
                <p className="py-10 text-center text-xs text-neutral-500">Loading prices…</p>
              ) : variants.length === 0 ? (
                <p className="py-10 text-center text-xs text-neutral-500">No structured prices found.</p>
              ) : (
                <div className="mt-5 space-y-4">
                  {groupedVariants.map(([category, rows]) => (
                    <div key={category} className="rounded-2xl border border-neutral-800 bg-neutral-950/40 p-4">
                      <span className="mb-3 block text-xs font-semibold uppercase tracking-wider text-neutral-400">
                        {CATEGORY_STYLE[category]?.label ?? category}
                      </span>
                      <div className="space-y-2">
                        {rows.map((v) => (
                          <div
                            key={v.id}
                            className="flex flex-wrap items-center gap-3 rounded-xl bg-neutral-900/70 px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium text-neutral-200">{v.item_name}</p>
                              <p className="text-[10px] text-neutral-500">{v.label || v.variant_id}</p>
                            </div>
                            <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">
                              <IndianRupee className="h-3 w-3" />
                              <input
                                type="number"
                                min={0}
                                value={v.price_inr}
                                onChange={(e) =>
                                  setVariants((prev) =>
                                    prev.map((row) =>
                                      row.id === v.id
                                        ? { ...row, price_inr: parseInt(e.target.value, 10) || 0 }
                                        : row
                                    )
                                  )
                                }
                                className="w-24 rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-200 focus:border-amber-500 focus:outline-none"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setVariants((prev) =>
                                  prev.map((row) =>
                                    row.id === v.id ? { ...row, is_available: !row.is_available } : row
                                  )
                                )
                              }
                              className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                                v.is_available
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-rose-500/15 text-rose-300"
                              }`}
                            >
                              {v.is_available ? "Available" : "Unavailable"}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPrices(false)}
                  className="rounded-xl border border-neutral-800 px-4 py-2.5 text-xs font-semibold text-neutral-300 hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={savePrices}
                  disabled={variantsSaving || variantsLoading || variants.length === 0}
                  className="rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-gold-foreground hover:bg-amber-400 disabled:opacity-50"
                >
                  {variantsSaving ? "Saving…" : "Save Prices"}
                </button>
              </div>
            </div>
          </ModalBackdrop>
        )}

        {showImport && (
          <MenuImportDialog onClose={() => setShowImport(false)} onDone={() => fetchProducts(true)} />
        )}

        {showCleanup && <MenuCleanupDialog onClose={() => setShowCleanup(false)} onDone={() => fetchProducts(true)} />}

        {deleteTarget && (
          <DeleteMenuItemDialog
            product={deleteTarget}
            onClose={() => setDeleteTarget(null)}
            onDone={() => {
              setDeleteTarget(null);
              fetchProducts(true);
            }}
          />
        )}

        {/* Add/Edit Modal */}
        {isModalOpen && editingProduct && (() => {
          const nameMissing = !editingProduct.name?.trim();
          const priceIssue = checkVariants(editVariants);
          const dirty = initialForm.current !== null && JSON.stringify([editingProduct, editVariants]) !== initialForm.current;
          const tabs: Array<{ id: EditTab; label: string; icon: LucideIcon; issue: boolean }> = [
            { id: "basics", label: "Basics", icon: PencilLine, issue: nameMissing },
            { id: "prices", label: "Prices & stock", icon: IndianRupee, issue: Boolean(priceIssue) },
            { id: "details", label: "Ingredients", icon: Leaf, issue: false },
            { id: "serving", label: "Serving", icon: Thermometer, issue: false },
          ];
          const set = (patch: Partial<Product>) => setEditingProduct({ ...editingProduct, ...patch });
          // Pressing Save with a problem in a hidden tab opens that tab first, then the usual message appears.
          const submit = (e: React.FormEvent) => {
            if (nameMissing) setEditTab("basics");
            else if (priceIssue) setEditTab("prices");
            void handleSaveModal(e);
          };
          const servedChips: Array<{ label: string; icon: LucideIcon }> = [
            { label: "Warm", icon: Flame },
            { label: "Chilled", icon: Snowflake },
            { label: "Room temperature", icon: Sun },
          ];
          return (
          <ModalBackdrop onClose={() => setIsModalOpen(false)}>
            <div className="adm-modal relative flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-neutral-800 bg-neutral-900 text-neutral-200 shadow-2xl">
              {/* Header */}
              <div className="flex items-center gap-3 px-5 pt-5 pb-3 sm:px-6">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
                  {editingProduct.id ? <Pencil className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-serif text-lg font-bold text-neutral-100">
                    {editingProduct.name?.trim() || (editingProduct.id ? "Edit item" : "New item")}
                  </h2>
                  <p className="text-xs text-neutral-500">{editingProduct.id ? "Editing item" : "New item"}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  aria-label="Close"
                  className="shrink-0 rounded-lg p-2 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Tabs */}
              <div role="tablist" aria-label="Item sections" className="adm-scroll flex gap-1 overflow-x-auto border-b border-neutral-800 px-3 sm:px-4">
                {tabs.map((t) => {
                  const Icon = t.icon;
                  const on = editTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setEditTab(t.id)}
                      className={`adm-no-lift relative flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        on ? "border-amber-400 text-amber-300" : "border-transparent text-neutral-400 hover:text-neutral-200"
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {t.label}
                      {t.issue && <span className="h-1.5 w-1.5 rounded-full bg-rose-500" title="Needs attention" />}
                    </button>
                  );
                })}
              </div>

              <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
                  {/* ===== Basics ===== */}
                  <div role="tabpanel" className={editTab === "basics" ? "space-y-5" : "hidden"}>
                    <div className="grid gap-5 sm:grid-cols-[10rem_minmax(0,1fr)]">
                      {/* Photo */}
                      <div>
                        <div className="flex aspect-square items-center justify-center overflow-hidden rounded-2xl border border-dashed border-neutral-700 bg-neutral-950">
                          {isUsableImage(editingProduct.image_url) ? (
                            <img src={editingProduct.image_url!} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex flex-col items-center gap-1.5 text-neutral-500">
                              <Camera className="h-6 w-6" aria-hidden="true" />
                              <span className="text-[11px]">No photo</span>
                            </div>
                          )}
                        </div>
                        <div className="mt-2 flex gap-1.5">
                          <Tip text="Upload a photo" className="block flex-1">
                            <label
                              className={`adm-no-lift flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-neutral-700 bg-neutral-900 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-800 ${
                                photoUploading ? "pointer-events-none opacity-60" : ""
                              }`}
                            >
                              {photoUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                              <span className="sr-only">Upload photo</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file || !editingProduct) return;
                          setPhotoUploading(true);
                          try {
                            const url = await uploadMenuImage(
                              file,
                              editingProduct.category || "menu",
                              editingProduct.slug || editingProduct.name || "item",
                            );
                            setEditingProduct((cur) => (cur ? { ...cur, image_url: url } : cur));
                            toast.success("Photo uploaded. Save the item to use it.");
                          } catch (err: any) {
                            toast.error(err?.message || "Could not upload the photo");
                          } finally {
                            setPhotoUploading(false);
                          }
                        }}
                      />
                            </label>
                          </Tip>
                          {editingProduct.image_url && (
                            <Tip text="Remove photo" className="block flex-1">
                              <button
                                type="button"
                                aria-label="Remove photo"
                                onClick={() => {
                                  set({ image_url: "" });
                                  toast.info("Photo removed. Save the item to finish; the file is deleted from storage if no other item uses it.");
                                }}
                                className="adm-no-lift flex w-full items-center justify-center rounded-xl border border-rose-500/40 bg-rose-500/10 py-2 text-rose-300 hover:bg-rose-500/20"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </Tip>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0 space-y-4">
                        <div>
                          <FieldLabel icon={PencilLine}>Name</FieldLabel>
                          <input
                            type="text"
                            value={editingProduct.name || ""}
                            onChange={(e) => set({ name: e.target.value })}
                            placeholder="Pistachio Kunafa"
                            className={INPUT_CLS}
                          />
                        </div>
                        <div>
                          <FieldLabel icon={LayoutGrid}>Category</FieldLabel>
                          <Segmented<ProductCategory>
                            label="Category"
                            value={(editingProduct.category || "kunafa") as ProductCategory}
                            onChange={(v) => set({ category: v })}
                            options={[
                              { value: "kunafa", label: "Kunafa", icon: Cake, hint: "Kunafa", on: "border-amber-500/60 bg-amber-500/15 text-amber-300" },
                              { value: "baklava", label: "Baklava", icon: LayoutGrid, hint: "Baklava", on: "border-amber-500/60 bg-amber-500/15 text-amber-300" },
                              { value: "gelato", label: "Gelato", icon: IceCream, hint: "Gelato", on: "border-amber-500/60 bg-amber-500/15 text-amber-300" },
                            ]}
                          />
                        </div>
                        <div>
                          <FieldLabel icon={Sparkles}>Status</FieldLabel>
                          <Segmented<ProductStatus>
                            label="Status"
                            value={(editingProduct.status || "active") as ProductStatus}
                            onChange={(v) => set({ status: v })}
                            options={[
                              { value: "active", label: "Active", icon: CheckCircle2, hint: "Visible on the website and can be ordered", on: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300" },
                              { value: "sold_out", label: "Sold out", icon: Ban, hint: "Visible, but cannot be ordered", on: "border-rose-500/50 bg-rose-500/15 text-rose-300" },
                              { value: "hidden", label: "Hidden", icon: EyeOff, hint: "Not shown on the website", on: "border-neutral-600 bg-neutral-800 text-neutral-200" },
                              { value: "draft", label: "Draft", icon: FilePen, hint: "Still being prepared. Not shown on the website", on: "border-amber-500/60 bg-amber-500/15 text-amber-300" },
                            ]}
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <FieldLabel icon={PencilLine}>Description</FieldLabel>
                      <textarea
                        rows={3}
                        value={editingProduct.description || ""}
                        onChange={(e) => set({ description: e.target.value })}
                        placeholder="A short description customers will read"
                        className={INPUT_CLS}
                      />
                    </div>

                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-neutral-800 bg-neutral-950 p-3 text-xs text-neutral-300 transition-colors hover:border-neutral-700">
                      <span className="flex items-center gap-2">
                        <Star className="h-4 w-4 text-amber-400" /> Feature on website
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean(editingProduct.is_featured)}
                        onChange={(e) => set({ is_featured: e.target.checked })}
                        className="h-4 w-4 accent-[#d39c54]"
                      />
                    </label>

                    <details className="group rounded-xl border border-neutral-800">
                      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-xs font-medium text-neutral-400 hover:text-neutral-200">
                        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                        More options
                        <ChevronDown className="ml-auto h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                      </summary>
                      <div className="space-y-4 border-t border-neutral-800 p-3">
                        <div>
                          <FieldLabel icon={ImageIcon} hint="The web address of the photo. Filled in automatically when you upload.">Photo link</FieldLabel>
                          <input
                            type="text"
                            value={editingProduct.image_url || ""}
                            onChange={(e) => set({ image_url: e.target.value })}
                            placeholder="https://… or /images/item.jpg"
                            className={INPUT_CLS}
                          />
                        </div>
                        <div>
                          <FieldLabel icon={Info} hint="Read aloud by screen readers and shown if the photo cannot load.">Photo description</FieldLabel>
                          <input
                            type="text"
                            value={editingProduct.image_alt || ""}
                            onChange={(e) => set({ image_alt: e.target.value })}
                            placeholder="A golden kataifi Cream Kunafa topped with pistachio powder"
                            className={INPUT_CLS}
                          />
                        </div>
                        <div>
                          <FieldLabel icon={GripVertical} hint="Lower numbers come first on the menu.">Position</FieldLabel>
                          <input
                            type="number"
                            value={editingProduct.sort_order ?? 1}
                            onChange={(e) => set({ sort_order: parseInt(e.target.value, 10) || 0 })}
                            className={INPUT_CLS}
                          />
                        </div>
                      </div>
                    </details>
                  </div>

                  {/* ===== Prices and stock ===== */}
                  <div role="tabpanel" className={editTab === "prices" ? "space-y-4" : "hidden"}>
                    <VariantEditor
                      rows={editVariants}
                      onChange={setEditVariants}
                      folder={editingProduct.category || "menu"}
                      baseName={editingProduct.slug || editingProduct.name || "item"}
                      loading={editVariantsLoading}
                    />
                  </div>

                  {/* ===== Ingredients and allergens ===== */}
                  <div role="tabpanel" className={editTab === "details" ? "space-y-5" : "hidden"}>
                    <div>
                      <FieldLabel icon={Leaf} hint="Shown on the website as a comma-separated list.">Ingredients</FieldLabel>
                      <TagInput
                        label="Ingredients"
                        value={editingProduct.ingredients ?? []}
                        onChange={(next) => set({ ingredients: next })}
                        placeholder="Type an ingredient and press Enter"
                        suggestions={INGREDIENT_SUGGESTIONS}
                      />
                    </div>

                {/* Allergens: one list. Each allergen has its own optional detail, shown in brackets on the website. */}
                <div>
                  <FieldLabel icon={Wheat} hint="Each allergen shows on the website, with the detail you type in brackets.">Allergens</FieldLabel>
                  {(() => {
                    const rows = allergenRows(editingProduct.allergens, editingProduct.allergen_notes);
                    const apply = (next: AllergenRow[]) =>
                      setEditingProduct({
                        ...editingProduct,
                        allergens: next.map((r) => r.key),
                        allergen_notes: rowsToNotes(next),
                      });
                    const has = (k: string) => rows.some((r) => r.key.toLowerCase() === k.toLowerCase());
                    const add = (name: string) => {
                      const v = name.trim();
                      if (!v || has(v)) return;
                      apply([...rows, { key: v.toLowerCase(), name: v.charAt(0).toUpperCase() + v.slice(1), detail: "" }]);
                    };
                    const setDetail = (key: string, detail: string) =>
                      apply(rows.map((r) => (r.key === key ? { ...r, detail } : r)));
                    const remove = (key: string) => apply(rows.filter((r) => r.key !== key));
                    return (
                      <>
                        {rows.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-neutral-800 px-3 py-2.5 text-xs text-neutral-500">
                            No allergens. Tap one below if this item contains it.
                          </p>
                        ) : (
                          <ul className="space-y-2">
                            {rows.map((r) => (
                              <li key={r.key} className="flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2">
                                <span className="w-24 shrink-0 truncate rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-center text-xs font-semibold text-amber-300 capitalize">
                                  {r.name}
                                </span>
                                <input
                                  type="text"
                                  value={r.detail}
                                  onChange={(e) => setDetail(r.key, e.target.value.replace(/[|()]/g, ""))}
                                  placeholder={
                                    parseAllergen(r.name).detail
                                      ? `Website default: ${parseAllergen(r.name).detail}`
                                      : "Detail in brackets (optional)"
                                  }
                                  aria-label={`${r.name} detail`}
                                  className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-900 p-2 text-base text-neutral-200 focus:border-amber-500 focus:outline-none sm:text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() => remove(r.key)}
                                  aria-label={`Remove ${r.name}`}
                                  title="Remove"
                                  className="adm-no-lift shrink-0 rounded-lg border border-neutral-800 px-2.5 py-1.5 text-sm text-neutral-400 hover:border-rose-500/50 hover:text-rose-400"
                                >
                                  ✕
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-neutral-500">Add:</span>
                          {ALLERGEN_OPTIONS.filter((o) => !has(o)).map((o) => (
                            <button
                              type="button"
                              key={o}
                              onClick={() => add(o)}
                              className="adm-no-lift rounded-lg border border-neutral-800 bg-neutral-950 px-2.5 py-1 text-xs font-medium text-neutral-400 capitalize hover:text-neutral-200"
                            >
                              + {o}
                            </button>
                          ))}
                        </div>
                        <div className="mt-2 flex gap-2">
                          <input
                            type="text"
                            value={newAllergen}
                            onChange={(e) => setNewAllergen(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                add(newAllergen);
                                setNewAllergen("");
                              }
                            }}
                            placeholder="Other allergen, e.g. Coconut, Kiwi, Alcohol…"
                            aria-label="Add another allergen"
                            className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-2.5 text-base text-neutral-200 focus:border-amber-500 focus:outline-none sm:text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              add(newAllergen);
                              setNewAllergen("");
                            }}
                            disabled={!newAllergen.trim()}
                            className="adm-no-lift shrink-0 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Add
                          </button>
                        </div>
                        {rows.length > 0 && (
                          <p className="mt-2 text-[11px] text-neutral-500">
                            The website shows:{" "}
                            <span className="text-neutral-300">
                              {rows.map((r) => parseAllergen(allergenLabel(r)).displayName).join("  ·  ")}
                            </span>
                            <br />
                            Leave a detail empty to show the standard wording, or type your own to replace it.
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>


                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <FieldLabel icon={CakeSlice}>Topping</FieldLabel>
                        <input
                          type="text"
                          value={editingProduct.topping || ""}
                          onChange={(e) => set({ topping: e.target.value })}
                          placeholder="Pistachio powder"
                          className={INPUT_CLS}
                        />
                      </div>
                      <div>
                        <FieldLabel icon={Weight}>Weight</FieldLabel>
                        <input
                          type="text"
                          value={editingProduct.weight || ""}
                          onChange={(e) => set({ weight: e.target.value })}
                          placeholder="165 grams - 175 grams approx"
                          className={INPUT_CLS}
                        />
                      </div>
                    </div>

                    <div>
                      <FieldLabel icon={Salad}>Dietary</FieldLabel>
                      <TagInput
                        label="Dietary"
                        value={editingProduct.dietary ?? []}
                        onChange={(next) => set({ dietary: next })}
                        placeholder="Vegetarian"
                        suggestions={DIETARY_SUGGESTIONS}
                      />
                    </div>
                  </div>

                  {/* ===== Serving and care ===== */}
                  <div role="tabpanel" className={editTab === "serving" ? "space-y-5" : "hidden"}>
                    <div>
                      <FieldLabel icon={Thermometer}>Served</FieldLabel>
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {servedChips.map((c) => {
                          const Icon = c.icon;
                          const on = (editingProduct.temperature || "").trim().toLowerCase() === c.label.toLowerCase();
                          return (
                            <button
                              key={c.label}
                              type="button"
                              onClick={() => set({ temperature: on ? "" : c.label })}
                              className={`adm-no-lift inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                                on ? "border-amber-500/60 bg-amber-500/15 text-amber-300" : "border-neutral-800 bg-neutral-950 text-neutral-400 hover:text-neutral-200"
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                              {c.label}
                            </button>
                          );
                        })}
                      </div>
                      <input
                        type="text"
                        value={editingProduct.temperature || ""}
                        onChange={(e) => set({ temperature: e.target.value })}
                        placeholder="Or type your own, e.g. Slightly warm"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div>
                      <FieldLabel icon={Hourglass}>Shelf life</FieldLabel>
                      <input
                        type="text"
                        value={editingProduct.shelf_life || ""}
                        onChange={(e) => set({ shelf_life: e.target.value })}
                        placeholder="12 hours"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div>
                      <FieldLabel icon={Archive}>Storage</FieldLabel>
                      <textarea
                        rows={3}
                        value={editingProduct.storage || ""}
                        onChange={(e) => set({ storage: e.target.value })}
                        placeholder="Store in an airtight container at room temperature or in the refrigerator."
                        className={INPUT_CLS}
                      />
                    </div>
                  </div>
                </div>

                {/* Always-visible actions */}
                <div className="flex items-center gap-3 border-t border-neutral-800 bg-neutral-900 px-5 py-3 sm:px-6">
                  <span className="flex flex-1 items-center gap-1 text-xs text-neutral-500" aria-live="polite">
                    {dirty ? (
                      <>
                        <Dot className="-ml-2 h-6 w-6 text-amber-400" aria-hidden="true" />
                        <span className="-ml-1.5 text-neutral-300">Unsaved changes</span>
                      </>
                    ) : (
                      "No changes yet"
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="adm-no-lift rounded-xl border border-neutral-700 px-4 py-2.5 text-xs font-medium text-neutral-300 hover:bg-neutral-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-gold-foreground shadow transition-colors hover:bg-amber-400 disabled:opacity-60"
                  >
                    {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {isSaving ? "Saving…" : "Save"}
                  </button>
                </div>
              </form>
            </div>
          </ModalBackdrop>
          );
        })()}
      </div>
    </>
  );
}
