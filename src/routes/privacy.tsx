import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "../components/LegalPage";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — Mithara" },
      {
        name: "description",
        content:
          "How Mithara collects, uses, shares, stores and deletes your information when you order or sign in, including with Google.",
      },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <LegalPage eyebrow="Your information" title="Privacy Policy" updated="16 December 2026">
      <p>
        Mithara (&ldquo;Mithara&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;) is a dessert house that takes orders
        for delivery and pickup through this website, <a href="https://www.mithara.in">www.mithara.in</a>. This
        policy explains exactly what personal information we collect through the website, why we collect it, who
        it is shared with, how long we keep it and how you can have it corrected or deleted. It applies to
        customers who create an account or place an order, including those who sign in with Google.
      </p>

      <h2>1. Information we collect</h2>
      <p>
        <strong>Information you give us</strong> when you create an account, save an address or place an order:
      </p>
      <ul>
        <li>Your name, email address and WhatsApp / phone number.</li>
        <li>Delivery addresses you save, and your choice of delivery or pickup.</li>
        <li>
          Your orders: the items, quantities, amount, date and time, delivery or pickup details, payment method
          chosen and whether the order has been paid, and any notes you add.
        </li>
        <li>Messages you send us about an order or a return.</li>
      </ul>
      <p>
        <strong>Information we get from Google</strong> if you choose &ldquo;Continue with Google&rdquo;: your name,
        your email address and a link to your Google profile picture. See section 3 for exactly how this is used.
      </p>
      <p>
        <strong>Information stored in your browser.</strong> We use your browser&rsquo;s storage to keep you signed
        in and to remember things like your cart and preferences on this device. We do not use advertising
        cookies, and we do not use third-party analytics or tracking tools on this website.
      </p>
      <p>
        We do not collect or store your card number, UPI PIN or bank account details on this website. Today,
        payment is made in cash or UPI when you collect or receive your order. If we add online payment later, it
        will be handled by a payment provider and we will update this policy first.
      </p>

      <h2>2. How we use your information</h2>
      <ul>
        <li>To create and manage your account and keep you signed in.</li>
        <li>To accept, prepare, deliver or hand over your order, and to contact you about it, usually on WhatsApp or by phone.</li>
        <li>To show you your order history, invoices and saved addresses.</li>
        <li>To handle cancellations, returns, refunds and questions.</li>
        <li>To keep the website and our shop systems secure, and to prevent misuse.</li>
        <li>To keep records that the law requires, such as invoices and tax records.</li>
      </ul>
      <p>
        We do not sell your personal information. We do not use it for advertising, and we do not share it with
        advertisers or data brokers.
      </p>

      <h2>3. Google user data (Sign in with Google)</h2>
      <p>
        If you sign in with Google, we receive only your <strong>name</strong>, <strong>email address</strong>{" "}
        and <strong>profile picture link</strong> through Google&rsquo;s standard sign-in. We do not receive your
        Google password, and we do not access your Gmail, Google Drive, Contacts, Calendar or any other Google
        service.
      </p>
      <ul>
        <li>
          <strong>What we use it for:</strong> only to create your Mithara account, recognise you when you come back
          and show your name on your orders. Your email is also used to contact you about your order if needed.
          We do not use your profile picture; it is simply kept with your account by our sign-in provider.
        </li>
        <li>
          <strong>Who it is shared with:</strong> it is not sold, rented or shared with anyone for advertising. It is
          processed only by the service providers listed in section 4 so the website can work, and it can be seen by
          our own staff who handle orders.
        </li>
        <li>
          <strong>Where it is stored:</strong> in our Supabase database, together with the rest of your account, behind
          access rules so that only you and our order staff can see it. It is not copied into any other system.
        </li>
        <li>
          <strong>How long we keep it:</strong> for as long as your account exists. It is deleted when your account is
          deleted (see section 6).
        </li>
        <li>
          <strong>Your control:</strong> you can stop using Google sign-in at any time and remove Mithara&rsquo;s
          access from your Google Account under &ldquo;Security&rdquo; &rarr; &ldquo;Third-party apps &amp; services&rdquo;.
        </li>
      </ul>
      <p>
        Mithara&rsquo;s use of information received from Google follows the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
          Google API Services User Data Policy
        </a>
        , including its Limited Use requirements.
      </p>

      <h2>4. Who else handles your information</h2>
      <p>We use these service providers to run the website. They handle information only to provide their service to us:</p>
      <ul>
        <li>
          <strong>Supabase</strong> &mdash; stores accounts, orders and addresses in a database and handles sign-in
          (including Google sign-in).
        </li>
        <li>
          <strong>Vercel</strong> &mdash; hosts and serves the website.
        </li>
        <li>
          <strong>Google</strong> &mdash; provides the &ldquo;Continue with Google&rdquo; sign-in, if you use it.
        </li>
        <li>
          <strong>WhatsApp (Meta)</strong> &mdash; only when you message us or we message you about an order.
        </li>
      </ul>
      <p>
        Our own staff see your name, phone number, delivery address and order so they can prepare and deliver it;
        access is limited by role. We may also disclose information if the law or a valid legal request requires it.
      </p>

      <h2>5. How long we keep your information</h2>
      <p>
        We keep your account and order history while your account is open. After an account is deleted, we keep only
        the order and invoice records that we must keep for accounting, tax or legal reasons, and remove the rest.
      </p>

      <h2>6. Your choices: access, correction and deletion</h2>
      <ul>
        <li>You can view and update your name, phone number and addresses in your profile.</li>
        <li>
          To <strong>delete your account and personal information</strong>, or to ask for a copy of it, email us at{" "}
          <a href="mailto:mitharaindia@gmail.com">mitharaindia@gmail.com</a> from the email address on your account.
          We will confirm and act on your request, normally within 30 days.
        </li>
        <li>You can ask us to stop contacting you about anything other than an order you have placed.</li>
      </ul>

      <h2>7. Security</h2>
      <p>
        Connections to this website are encrypted. Customer details and orders are protected by access rules, so
        customers can see only their own data and staff can see only what their role needs. No online service is
        perfectly secure, so we also ask you to keep your sign-in private.
      </p>

      <h2>8. Children</h2>
      <p>
        This website is meant for adults placing orders. We do not knowingly collect personal information from
        children under 13. If you think a child has given us information, email us and we will delete it.
      </p>

      <h2>9. Changes to this policy</h2>
      <p>
        If we change this policy, we will update the date at the top of this page. If we ever change how we use
        Google user data, we will tell you through a notice on this website before the change takes effect, and we
        will not use it for a new purpose without your consent.
      </p>

      <h2>10. Contact us</h2>
      <p>
        Mithara &middot; <a href="https://www.mithara.in">www.mithara.in</a> &middot; Email:{" "}
        <a href="mailto:mitharaindia@gmail.com">mitharaindia@gmail.com</a>
      </p>
    </LegalPage>
  );
}
