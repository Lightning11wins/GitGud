// GitGud, a fast client for GitHub issues and pull requests.
// Copyright (C) 2026  LightSys Technology Services, Inc.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

import { UnverifiedIcon, VerifiedIcon } from "@primer/octicons-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { intentHandlers, speculate } from "@/api/prefetch";
import { queryClient } from "@/api/queryClient";
import { Avatar } from "@/components/Avatar";
import { ErrorBanner } from "@/components/ErrorBanner";
import { Popover } from "@/components/Popover";
import { RelativeTime } from "@/components/RelativeTime";
import { Spinner } from "@/components/Spinner";
import { signatureQueryOptions, type PullCommit, type SignatureDetail } from "./api";
import { CopyButton } from "./util";

const DOCS = "https://docs.github.com/en/authentication/managing-commit-signature-verification";

/** Why GitHub didn't verify a signature, by `GitSignatureState`. */
const REASONS: Record<string, string> = {
  INVALID: "The signature doesn't match the commit, so the commit may have changed after it was signed.",
  MALFORMED_SIG: "The signature is malformed.",
  UNKNOWN_KEY: "The key that made this signature isn't on any GitHub account.",
  BAD_EMAIL: "The signature's email doesn't match the committer's email.",
  UNVERIFIED_EMAIL: "The signer hasn't verified the signature's email on GitHub.",
  NO_USER: "No GitHub account has the signature's email.",
  UNKNOWN_SIG_TYPE: "GitHub doesn't support this kind of signature.",
  UNSIGNED: "The commit isn't signed.",
  GPGVERIFY_UNAVAILABLE: "GitHub's verification service was unavailable. Try again later.",
  GPGVERIFY_ERROR: "GitHub's verification service failed. Try again later.",
  NOT_SIGNING_KEY: "The key that made this signature isn't allowed to sign.",
  EXPIRED_KEY: "The key that made this signature has expired.",
  OCSP_PENDING: "The signature is valid, but GitHub hasn't finished checking whether its certificate was revoked.",
  OCSP_ERROR: "The signature is valid, but GitHub couldn't check whether its certificate was revoked.",
  BAD_CERT: "GitHub couldn't verify the signing certificate or its chain.",
  OCSP_REVOKED: "A certificate in the signing chain was revoked.",
};

/** GitHub's Verified or Unverified label; nothing for unsigned commits. Clicking it shows who signed the commit, with which key, and what GitHub concluded. */
export function SignatureLabel({ signature, owner, repo, oid }: { signature: PullCommit["signature"]; owner: string; repo: string; oid: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!signature) return null;
  const options = signatureQueryOptions(owner, repo, oid);
  return (
    <>
      <button
        type="button"
        className={`label signature-label ${signature.isValid ? "verified" : "unverified"}`}
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
        {...intentHandlers(() => speculate(JSON.stringify(options.queryKey), () => queryClient.prefetchQuery(options)))}
      >
        {signature.isValid ? "Verified" : "Unverified"}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={400}>
          <SignatureDetails owner={owner} repo={repo} oid={oid} />
        </Popover>
      )}
    </>
  );
}

function SignatureDetails({ owner, repo, oid }: { owner: string; repo: string; oid: string }) {
  const q = useQuery(signatureQueryOptions(owner, repo, oid));
  if (!q.data) {
    if (q.error) return <ErrorBanner error={q.error} />;
    return (
      <div className="signature-loading">
        <Spinner label="Loading signature" />
      </div>
    );
  }
  const s = q.data.signature;
  if (!s) return <div className="signature-summary muted">This commit isn't signed.</div>;
  const key = s.keyId ? { label: "GPG key ID", value: s.keyId } : s.keyFingerprint ? { label: "SSH key fingerprint", value: s.keyFingerprint } : null;
  return (
    <>
      <div className={`signature-summary ${s.isValid ? "verified" : "unverified"}`}>
        {s.isValid ? <VerifiedIcon className="signature-icon" /> : <UnverifiedIcon className="signature-icon" />}
        <div>
          <strong>{summary(s, q.data.committer)}</strong>
          {!s.isValid && <div className="muted">{REASONS[s.state] ?? `GitHub reports the state ${s.state}.`}</div>}
        </div>
      </div>
      <dl className="signature-facts">
        {s.signer && !s.wasSignedByGitHub && (
          <>
            <dt>Signer</dt>
            <dd className="row">
              <Avatar src={s.signer.avatarUrl} size={16} login={s.signer.login} />
              <Link to={`/${s.signer.login}`}>{s.signer.login}</Link>
            </dd>
          </>
        )}
        {s.email && (
          <>
            <dt>Email</dt>
            <dd className="truncate" title={s.email}>
              {s.email}
            </dd>
          </>
        )}
        {key && (
          <>
            <dt>{key.label}</dt>
            <dd className="row">
              <code className="mono signature-key">{key.value}</code>
              <CopyButton text={key.value} label={`Copy ${key.label}`} size={12} />
            </dd>
          </>
        )}
        {s.verifiedAt && (
          <>
            <dt>Verified</dt>
            <dd>
              <RelativeTime date={s.verifiedAt} />
            </dd>
          </>
        )}
      </dl>
      <div className="signature-footer">
        {s.isValid ? (
          <a href={`${DOCS}/displaying-verification-statuses-for-all-of-your-commits`} target="_blank" rel="noopener noreferrer">
            Learn about vigilant mode
          </a>
        ) : (
          <a href={`${DOCS}/about-commit-signature-verification`} target="_blank" rel="noopener noreferrer">
            Learn about signature verification
          </a>
        )}
      </div>
    </>
  );
}

function summary(s: NonNullable<SignatureDetail["signature"]>, committer: string | null): string {
  if (!s.isValid) return "GitHub couldn't verify this commit's signature.";
  if (s.wasSignedByGitHub) return "This commit was created on GitHub and signed with GitHub's verified signature.";
  if (committer && s.signer?.login === committer) return "This commit was signed with the committer's verified signature.";
  return "This commit was signed with a verified signature.";
}
