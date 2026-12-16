import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "../components/LegalPage";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — Mithara" },
      {
        name: "description",
        content: "How Mithara collects, uses and protects your information when you order or sign in.",
      },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <LegalPage eyebrow="Your information" title="Privacy Policy" updated="16 December 2026">
      <p>
        This policy explains what information Mithara (&ldquo;we&rdquo;, &ldquo;us&rdquo;) collects when you
        use this website to browse, sign in and place orders, and how we use it. We keep it to what we need to
        take and deliver your order.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> your name, email address and WhatsApp / phone number.
        </li>
        <li>
          <strong>Delivery details:</strong> the addresses you save and the delivery or pickup choice you make.
        </li>
        <li>
          <strong>Order details:</strong> what you ordered, when, the amount, and whether it has been paid.
        </li>
        <li>
          <strong>Sign in with Google:</strong> if you choose &ldquo;Continue with Google&rdquo;, Google shares
          your name and email address with us. We do not get your Google password and we cannot see anything else
          in your Google account. You still add your WhatsApp number with us.
        </li>
      </ul>
      <p>
        We do not collect or store your card number, UPI PIN or bank details on this website. If online
        payment is added in future, it will be handled by a payment provider and we will update this page.
      </p>

      <h2>How we use it</h2>
      <ul>
        <li>To prepare, deliver or hand over your order, and to contact you about it (usually on WhatsApp or by phone).</li>
        <li>To keep you signed in and show your past orders and saved addresses.</li>
        <li>To handle returns, cancellations and questions about an order.</li>
        <li>To keep the website and our shop systems secure and working.</li>
      </ul>
      <p>We do not sell your information, and we do not use it for advertising by other companies.</p>

      <h2>Who else handles it</h2>
      <p>
        We use trusted services to run the website: a hosting provider to serve the site, a database and sign-in
        provider (Supabase) to store accounts and orders, and Google if you use Google sign-in. They process
        information only to provide those services to us. Our staff see your name, phone number, address and order
        so they can prepare and deliver it. We may share information if the law requires it.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep your account and order history for as long as your account is open, and for as long as we need
        to for accounts, tax and dispute records after an order. You can ask us to delete your account at any time.
      </p>

      <h2>Your choices</h2>
      <p>
        You can see and update your name, phone number and addresses from your profile. You can ask us to
        correct or delete your information, or to stop contacting you, by emailing us at the address below. If you
        signed in with Google, you can also remove Mithara&rsquo;s access from your Google Account&rsquo;s security
        settings.
      </p>

      <h2>Security</h2>
      <p>
        Access to orders and customer details is limited to our signed-in staff by role, and the connection to this
        website is encrypted. No online service is perfectly secure, but we take care to protect your information.
      </p>

      <h2>Changes</h2>
      <p>If we change this policy we will update the date at the top of this page.</p>

      <h2>Contact us</h2>
      <p>
        Questions about your information? Email <a href="mailto:mitharaindia@gmail.com">mitharaindia@gmail.com</a>.
      </p>
    </LegalPage>
  );
}
