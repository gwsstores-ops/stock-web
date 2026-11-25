import AppHeader from "@/components/AppHeader";

export const metadata = {
  title: "Scan App Privacy Policy",
  description: "Privacy policy for the GWS Scan App"
};

export default function ScanAppPrivacyPage() {
  return (
    <main className="page-shell">
      <AppHeader title="Scan App Privacy Policy" />

      <section className="panel" style={{ lineHeight: 1.6 }}>
        <p>
          Scan App is an internal document filing tool used by GWS staff. It is
          not offered to the public.
        </p>

        <h2>What the app accesses</h2>
        <p>
          Scan App asks for access to Google Drive with the &quot;drive.file&quot;
          permission. This means it can only see and change files and folders
          that Scan App itself has created. It cannot read, change or delete any
          other files in your Google Drive.
        </p>

        <h2>What the app does with your data</h2>
        <ul>
          <li>
            It reads scanned PDF documents on the computer where the app is
            installed. Text recognition (OCR) runs on that computer.
          </li>
          <li>
            It uploads those PDFs to a &quot;Scan Archive&quot; folder in the
            connected Google Drive.
          </li>
          <li>
            It records the document details (such as document type, reference
            numbers, dates and recognised text) in a &quot;Scan Index&quot;
            Google Sheet that it creates in the same Drive.
          </li>
        </ul>

        <h2>Storage and security</h2>
        <p>
          The Google sign-in token is stored only on the computer where Scan App
          is installed. Documents and index data are stored in the connected
          Google Drive account and in a local backup folder on that computer.
          The app has no other servers and keeps no copies elsewhere.
        </p>

        <h2>Sharing</h2>
        <p>
          Scan App does not sell, share or send your data to any third party.
          Data is sent only to Google, to store the files and index in your own
          Google Drive.
        </p>

        <h2>Removing access</h2>
        <p>
          You can disconnect Scan App at any time in the app&apos;s Settings
          page, or remove its access at{" "}
          <a href="https://myaccount.google.com/permissions">
            https://myaccount.google.com/permissions
          </a>
          . Removing access does not delete files already stored in your Drive.
        </p>

        <h2>Contact</h2>
        <p>
          Questions about this policy:{" "}
          <a href="mailto:gwscerts@gmail.com">gwscerts@gmail.com</a>
        </p>
      </section>
    </main>
  );
}
