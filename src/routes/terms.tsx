import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "../components/LegalPage";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — Mithara" },
      {
        name: "description",
        content: "The terms for browsing, creating an account and ordering from Mithara.",
      },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <LegalPage eyebrow="Using Mithara" title="Terms of Service" updated="16 December 2026">
      <p>
        By using this website, creating an account or placing an order with Mithara (&ldquo;we&rdquo;,
        &ldquo;us&rdquo;), you agree to these terms. Please read them together with our{" "}
        <a href="/privacy">Privacy Policy</a>.
      </p>

      <h2>Your account</h2>
      <p>
        You can sign in with an email and password or with your Google account. Please give correct details,
        especially your phone number and address, so we can reach you about your order. You are responsible for
        activity on your account, so keep your sign-in private.
      </p>

      <h2>Orders</h2>
      <ul>
        <li>An order is confirmed when we accept it. We may decline or cancel an order, for example if an item is unavailable or we cannot deliver to your address, and we will tell you.</li>
        <li>Prices and availability are shown on the website and can change. The price shown when you place your order is the price you pay.</li>
        <li>Our desserts are made fresh in small batches. Preparation and delivery times shown are estimates.</li>
        <li>If you have an allergy, please tell us before you order. Our kitchen handles nuts, dairy, gluten and other common allergens.</li>
      </ul>

      <h2>Payment, delivery and pickup</h2>
      <p>
        Payment is taken in the way shown at checkout (for example cash or UPI when you collect or receive your
        order). Please be available at the delivery address or pickup time. If we cannot reach you, we may not
        be able to complete the order.
      </p>

      <h2>Cancellations and issues with an order</h2>
      <p>
        If something is wrong with your order, or you need to cancel or change it, contact us as soon as you can
        through WhatsApp or the email below and we will do our best to put it right. Because our desserts are
        made to order, cancellation may not be possible once preparation has started.
      </p>

      <h2>Using the website</h2>
      <p>
        Please use the website only for lawful purposes. Do not try to get into the staff or admin areas, interfere
        with the service, or use it to harm others. The Mithara name, logo, photos and content belong to us and
        may not be copied without our permission.
      </p>

      <h2>Our responsibility</h2>
      <p>
        We work to keep the website available and accurate, but we cannot promise it will always be free of
        errors or interruptions. To the extent the law allows, our responsibility for any order is limited to the
        amount you paid for it.
      </p>

      <h2>Changes</h2>
      <p>We may update these terms from time to time. The date at the top shows the latest version.</p>

      <h2>Contact us</h2>
      <p>
        Questions? Email <a href="mailto:mitharaindia@gmail.com">mitharaindia@gmail.com</a>.
      </p>
    </LegalPage>
  );
}
