import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Field, chooseLocalFile } from "./ToolLayout";
import { readPrivateKeyFile, type VaultItem } from "../lib/vaults";

export default function CredentialEditor({ item, onChange, disabled = false, autoFocus = false }: { item: VaultItem; onChange: (patch: Partial<VaultItem>) => void; disabled?: boolean; autoFocus?: boolean }) {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [revealed, setRevealed] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const importKey = async () => {
    setError(""); setReading(true);
    try {
      const path = await chooseLocalFile("Import private key");
      if (path && alive.current) {
        const value = await readPrivateKeyFile(path);
        if (alive.current) onChange({ value, keyPath: "", issue: "" });
      }
    } catch (e) { if (alive.current) setError(String(e)); }
    finally { if (alive.current) setReading(false); }
  };
  return <div className="credential-editor">
    <Field label="Label"><input aria-label="Credential label" autoFocus={autoFocus} maxLength={200} value={item.label} disabled={disabled} onChange={(e) => onChange({ label: e.target.value })}/></Field>
    <Field label="Username"><input aria-label="Credential username" autoComplete="off" autoCorrect="off" spellCheck={false} value={item.username ?? ""} disabled={disabled} onChange={(e) => onChange({ username: e.target.value })}/></Field>
    {item.kind === "login" && <Field label="Password"><div className="input-with-button"><input aria-label="Credential password" type={revealed ? "text" : "password"} autoComplete="new-password" spellCheck={false} value={item.value} disabled={disabled} onChange={(e) => onChange({ value: e.target.value })}/><button type="button" className="icon-button" aria-label={revealed ? "Hide credential password" : "Show credential password"} title={revealed ? "Hide credential password" : "Show credential password"} onClick={() => setRevealed(!revealed)}>{revealed ? <EyeOff size={15}/> : <Eye size={15}/>}</button></div></Field>}
    {item.kind === "privateKey" && <>
      <Field label="Private key"><div className="credential-key-actions"><button type="button" className="secondary-button" disabled={disabled || reading} onClick={() => void importKey()}>{reading ? "Importing…" : "Import key file"}</button><button type="button" className="secondary-button" onClick={() => setRevealed(!revealed)}>{revealed ? "Hide key" : "Show / paste key"}</button></div>{revealed ? <textarea aria-label="Private key contents" value={item.value} disabled={disabled || reading} spellCheck={false} autoCorrect="off" rows={7} onChange={(e) => onChange({ value: e.target.value, issue: "", keyPath: "" })}/> : <div className="credential-key-state">{item.value ? "Private key stored" : "Import or paste your private key"}</div>}</Field>
      <Field label="Key passphrase (optional)"><input aria-label="Credential passphrase" type="password" autoComplete="new-password" value={item.passphrase ?? ""} disabled={disabled} onChange={(e) => onChange({ passphrase: e.target.value })}/></Field>
      {item.issue && <p className="credential-warning" role="status">{item.issue}{item.keyPath && <><br/>{item.keyPath}</>}</p>}
    </>}
    {item.kind === "agent" && <p className="service-hint">The SSH agent manages the key. This item stores the username.</p>}
    {error && <p className="credential-warning" role="alert">{error}</p>}
  </div>;
}
