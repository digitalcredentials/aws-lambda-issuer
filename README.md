# aws-lambda-issuer

> [!IMPORTANT]
> **Alpha.** This is part of the Learner Credential Wallet alpha, an early test
> version. It is also a throw-away repository, built for testing the LCW
> sandbox's issuance flow, and not meant for long-term use: it may change
> without notice, be reset, or disappear entirely. We read issues, but may not
> answer or fix them during the alpha.

The LCW sandbox's **test issuer**, defined with
[AWS SAM](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/what-is-sam.html):
one Lambda that issues the on-demand LCW Alpha Testing Badge over a
[VCALM workflow exchange](https://www.w3.org/TR/vcalm-1.0/#workflows-and-exchanges),
and the S3+CloudFront-hosted React **claim page** wallets claim it from
([https://issuer.lcw-sandbox.org](https://issuer.lcw-sandbox.org)). The
wallet requests the badge as the welcome credential after registration, and
anyone can request it from the claim page.

The batch issuer that serves batches built in the wallet's Credential Issuer
screen is a separate service with its own collection page,
[batch-issuer-backend](https://github.com/digitalcredentials/batch-issuer-backend).
Nothing here depends on it.

## The badge exchange

One workflow, `lcw-sandbox-badge`:

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/workflows/lcw-sandbox-badge/exchanges` | Create an exchange; returns its URL and the CHAPI-ready `verifiablePresentationRequest` (DIDAuthentication query, challenge, domain, and `interact.service` endpoints). An optional JSON body `{"name": "..."}` puts that name on the issued credential's subject |
| POST | `/workflows/lcw-sandbox-badge/exchanges/{exchangeId}` | Participate: an empty body gets the DIDAuthentication request; a body with `verifiablePresentation` gets verified and answered with the issued credential. The LCW mobile wallet's shape is also accepted, a bare signed presentation as the body (challenge only, no domain), answered with the bare presentation holding the credential |
| GET | `/workflows/lcw-sandbox-badge/exchanges/{exchangeId}` | The exchange's state |
| POST | `/workflows/lcw-sandbox-badge/notifications` | Send a claim email: `{"name", "email"}` → SES mails the address a link to the collection page with `?name=` attached |

### Who may have the badge

The badge goes to wallet accounts, once each, and to people given the claim
code. A request has to carry one of:

- **`code`**: the claim code (the `ClaimCode` parameter), which the claim
  page's form asks for. It can be used any number of times.
- **`grant`**: a wallet account's grant. The wallet gets it from its back
  end (`POST /badge-grant` on lcw-back-end, signed as the account) and sends
  it with the notification; the issuer asks the back end whether it is good
  (`POST /badge-grant/redeem`), and to mark it used when the badge is
  issued, so an account gets one badge.
- **`token`**: what an emailed link carries. A notification mints one when
  its code or grant is accepted; it is good for one badge and for 7 days.

A notification takes a `code` or a `grant`; creating an exchange takes a
`token` or a `code`. Anything else is answered `403` with the reason in
`error`.

The wallet proves control of a DID by signing a DIDAuth presentation over the
exchange's challenge and domain (Ed25519Signature2020). The DIDAuthentication
query states the holder DID methods the issuer verifies (`acceptedMethods`:
`web` and `key`), so the wallet answers with its account's `did:web`
projection (served by its identity domain and resolved here over HTTPS)
rather than a fresh `did:key` per credential. On success the badge
is issued with `credentialSubject.id` set to that DID, signed with the
issuer's seed-derived `did:key`
(`did:key:z6MkqTkYhk9RioTvoaZurbKNDjMqNhjZ81hMywWP5F7i418r`), and returned
inside a presentation envelope, the exchange's final result. A completed
exchange replays its result idempotently; exchanges expire after 15 minutes
(DynamoDB TTL).

## The claim page

`collection-page/` is a small React app. Opened plain
(`https://issuer.lcw-sandbox.org`), it prompts for the name to put on the
badge and for the claim code: **Continue to claim** proceeds in this browser, or an email address turns it into a mailed claim link, which the
notifications endpoint emails back to this page with the name as a `?name=`
query parameter. Opened with a name, it shows the badge card for that name
with two claim options, each creating an exchange (passing the name along, so
the issued credential's subject carries it). **Add to Learner Credential
Web Wallet** sends this window to the web wallet with a claim link
(`<VITE_WALLET_URL>/#/request?issuer=…&vc_request_url=…&challenge=…&auth_type=bearer`):
the wallet asks the person, runs the exchange at `vc_request_url` itself, and
shows the badge in the wallet. There is no wallet chooser and no second
window, so it works where those do not (a mail app's own browser, for one).
**Choose a different wallet** hands the presentation request to the wallet the person
picks in the browser's wallet chooser ([CHAPI](https://chapi.io/)). The CHAPI call
goes through `navigator.credentialsPolyfill.credentials.get` rather than
`navigator.credentials.get`, which password-manager extensions (e.g.
1Password) can lock; a call that reaches the native API throws "No credential
type was specified in the request". The page must be served over HTTPS (CHAPI
requires a secure context), which is why the template fronts the bucket with
CloudFront rather than S3 website hosting.

The page has no button for the
[Learner Credential Wallet mobile app](https://github.com/openwallet-foundation-labs/learner-credential-wallet).
It had one until the alpha (issue 35): the app picks up a claim link only
when it is already open and unlocked, and otherwise the claim is lost.
The claim link's parameters are still the app's request link's
(`https://lcw.app/request?issuer=…&vc_request_url=…&challenge=…&auth_type=bearer`).

Without the build setting `VITE_WALLET_URL` the page does not know the web
wallet's address: Add to Learner Credential Web Wallet then opens the
wallet chooser, and Choose a different wallet is not shown.

The page also names the web wallet in its CHAPI request
(`recommendedHandlerOrigins`, from the same setting). The
wallet chooser otherwise lists only the wallets enabled in that browser, and
shows "your browser has unregistered your credential wallet" when there is
none: in a browser where the wallet was never enabled, in another browser
than the one it was enabled in (a mail app's own browser, for one), or in
Safari once it has deleted the record, which its tracking prevention does
after seven days of use without a visit to the chooser's site. A wallet the
page names is listed all the same, as "Recommended by" this page, and
choosing it enables it there. Without `VITE_WALLET_URL` the page names none.

## Parameters

- **`IssuerSeed`** (NoEcho, required): 64-char hex seed for the issuer's
  Ed25519 key. Keep it stable: the derived `did:key` is what verifiers
  register. The DID is listed in the
  [DCC member registry](https://github.com/digitalcredentials/dcc-registry)
  under the issuer's name, so changing the seed means a new registry entry.
  The deployed seed is also kept encrypted in AWS Systems Manager Parameter
  Store (`/lcw/alpha-testing-badge/issuer-seed`), so the identity can be
  moved to another stack.
- **`ClaimCode`** (NoEcho, required): the code the claim page asks for.
- **`WalletApiBase`**: the wallet's back end, which checks and uses wallet
  accounts' grants (default `https://api.lcw-sandbox.org`).
- **`IssuerName`** / **`IssuerUrl`**: the organization the badge names as its
  issuer and its website (defaults `Digital Credentials Commons`,
  `https://dccommons.org`). The emails name the same organization. The
  registry entry carries the same name: change the two together.
- **`WelcomeUrl`**: the welcome site's URL, without a trailing slash (the
  alpha's is `https://welcome.alpha.lcw.app`). The badge email's Share
  feedback link opens `<WelcomeUrl>/feedback?from=badge-email`. Empty (the
  default): the email has no feedback line.
- **`TermsUrl`** / **`PrivacyUrl`**: the alpha terms of use and the privacy
  notice, linked in the badge email's footer. Empty (the default) leaves
  that link out.
- **`DomainName`** / **`CertificateArn`** / **`HostedZoneId`**: the claim
  page's domain (default `issuer.lcw-sandbox.org`), its ACM certificate, and
  the Route 53 zone the alias records go in.
- **`NotifyFromEmail`** / **`SesIdentity`**: the address claim emails are sent
  from (default `issuer@lcw-sandbox.org`) and the verified SES identity it
  sends under (default `lcw-sandbox.org`, the domain identity the
  lcw-back-end stack verified).

## Deploy

```bash
sam build
sam deploy --guided   # pass IssuerSeed; later deploys reuse it

cd collection-page
cat > .env.production <<'ENV'
VITE_EXCHANGE_API=<ExchangeApi output>
VITE_WALLET_URL=<the web wallet's address, e.g. https://lcw-sandbox.org>
ENV
npm install && npm run build
aws s3 sync dist/ s3://<CollectionPageBucket output>/ --delete
aws cloudfront create-invalidation --distribution-id <CollectionPageDistributionId output> --paths "/*"
```

The `ExchangeApi` output is also the wallet's `VITE_ISSUER_API_BASE`.

## Test

```bash
cd src/issuer && npm install && npm test
```

Runs the whole exchange in-process with mocked AWS clients, playing the
wallet side with its own `did:key`: create → DIDAuthentication request → a
wrong challenge is rejected → a valid DIDAuth presentation gets the badge,
bound to the holder and signed by the seed-derived issuer DID → the
signature verifies → the completed exchange replays its result.

The lcw-front-end repo's `npm run test:claim` drives the same flow against
the deployed API using the wallet's own signing stack.

## License

MIT. See [LICENSE](LICENSE).
