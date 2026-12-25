# Azure infrastructure

Bicep models the existing QueueTunes resources and a staged `queuetun.es`
custom-domain setup. It does **not** deploy application code. Infrastructure
deployments are manual; application releases retain their CI-gated workflows.

## Deployment workflow

Keep templates and example parameters versioned in Git,
validate them in CI, and deploy from a locally authenticated Azure CLI.
There is no infrastructure deployment pipeline or additional pipeline
identity to configure.

1. Edit the Bicep templates or local production parameters. Keep the example
   in sync with any schema changes.
2. Compile locally using the commands below. Once the changes are explicitly
   committed/pushed, GitHub CI also compiles the templates and example
   on pull requests and pushes to `main`.
3. Select the intended Azure subscription and run validation plus what-if
   locally. CI compilation does not authenticate to Azure, detect live
   drift, check Azure permissions, or prove the deployment is safe.
4. Review the exact changes, then explicitly approve and apply the same
   files locally in incremental mode. Do not change templates or parameters
   between review and apply without running what-if again.
5. Verify the resulting resources and application behavior.

Use `main.bicep` with `production.local.bicepparam` for the hosting/monitoring/
identity baseline, respecting the adoption boundaries below. Use the
independently deployable domain module for staged DNS and hostname changes.
The existing application release workflows are unchanged.

## Inventory and adoption boundaries

| Resource | Current configuration |
| --- | --- |
| Resource group | `QueueTunes` (must already exist) |
| App Service plan | Existing Linux F1/Free plan, Germany West Central |
| Backend | `QueueTunesBackend`, HTTPS, `NODE\|18-lts` |
| Frontend | `QueueTunesFrontend`, Free, West Europe, GitHub deployment authorization |
| Monitoring | `QueueTunesBackend` Application Insights and `Application Insights Smart Detection` action group |
| Deployment identity | Existing managed identity, GitHub `Production` environment federation |
| Backend deployment access | Existing Website Contributor assignment, scoped only to the backend |
| New DNS | `queuetun.es`, public Azure DNS, apex alias and `www` CNAME |

The backend runtime differs from the repository's Node 22 target. This
adoption intentionally preserves Node 18; upgrade it separately. Production
parameters describe **existing-resource adoption**, not a fresh installation.
The identity's existing principal and assignment IDs must be verified before
each deployment; do not recreate the identity or apply these IDs elsewhere.

The external monitoring workspace is referenced only.
Its lifecycle and other applications are not owned here.

**Frontend adoption is opt-in and currently blocked:** the baseline defaults
`adoptFrontend` to `false`, referencing the live frontend without submitting
its configuration. Azure what-if reports deletion of `deploymentAuthPolicy`,
`trafficSplitting`, `backendRegion`, and `stableInboundIP` when the frontend
is submitted; these properties are absent from the supported Bicep write
schema. Do not suppress schema warnings or assume the preview is harmless.
Resolve the service/API limitation and explicitly review policy preservation
before enabling adoption. The desired frontend resource is modeled in
`modules/hosting.bicep`, but full frontend adoption is not yet verified.

App Service settings and connection strings are **not written by Bicep**.
Secrets remain server-side and the existing collections must stay intact.
Manage individual settings through the documented CLI merge operation or
another approved secure configuration system. Do not add an incomplete
`appsettings` resource: ARM can replace the entire collection even in
incremental mode. A future full settings model needs a complete secure input
strategy before it can be enabled.

The current backend `ALLOWED_ORIGINS` value is:

```text
https://happy-ground-0d8a70103.4.azurestaticapps.net,https://queuetun.es,https://www.queuetun.es
```

Both new origins were added using the App Service CLI's single-setting
merge operation, preserving the old origin and all other app settings.
No Bicep resource update is needed for that manual setting change because
the templates deliberately do not own the settings collection. Before
future CORS changes, read the latest value and preserve any additional
origins. Apply only the `ALLOWED_ORIGINS` key with `--output none`, then
verify the stored value and live CORS responses.

IONOS registration/nameserver delegation, Spotify's redirect allowlist,
GitHub environment protections, variables/secrets, and the Static Web App
default-domain operation are explicit external configuration steps.

## Validate and preview

Use an Azure CLI with Bicep typed imports and `.bicepparam` support (the
initial implementation was checked with CLI 2.92.0 and Bicep 0.50.24).
For a new checkout, copy `infra/example.bicepparam` to
`infra/production.local.bicepparam` only if the local file does not exist.
Replace all placeholders with the existing Azure resource names, full workspace
resource ID, role assignment GUID and managed identity principal ID. Never deploy
the example. Keep the real values in private storage; the local file is ignored
and will not follow a clone. Compiled parameter JSON also contains these values.

Select the intended subscription yourself; never rely on an unrelated
default account. Run from the repository root:

```bash
az account show --query '{subscription:name,state:state}' -o json
az bicep build --file infra/main.bicep --stdout > /dev/null
az bicep build-params --file infra/production.local.bicepparam --stdout > /dev/null
az deployment group validate -g QueueTunes --parameters infra/production.local.bicepparam
az deployment group what-if -g QueueTunes --parameters infra/production.local.bicepparam
```

CI compiles `main.bicep` and `example.bicepparam` without credentials. A failure also
blocks the existing application deployment gate, since it is part of
`CI - Lint, test, build`. CI never applies infrastructure or logs in to Azure.

Review what-if against live resource IDs, SKUs, locations, runtime, identity
access, tags, configuration, and application health. Reject any unexplained
replacement/deletion, removed settings, pricing change, or workflow generation.
The current backend preview lists four site-config values as additions
(`ftpsState`, `localMySqlEnabled`, `minTlsVersion`, `netFrameworkVersion`);
the separate live `az webapp config show` confirms their specified values
already exist. Recheck them; do not automatically accept future deltas.

Compilation, successful validation, and an empty what-if are not proof of
safe deployment. `Ignore` resources in a domain-only incremental preview
remain untouched; do not use complete deployment mode or delete-on-unmanage
deployment stacks.

Only after explicit approval of the reviewed baseline:

```bash
az deployment group create -g QueueTunes --name queuetunes-baseline \
  --mode Incremental --parameters infra/production.local.bicepparam
```

Verify existing identities, runtime, configuration, and application behavior
afterward. A no-op baseline does not need an unnecessary deployment.

## Domain stage 1: DNS records

The domain module can be deployed independently so DNS does not resubmit
hosting configuration while frontend adoption remains unresolved.
First check that the newly bought domain has no unexpected website, email,
TXT, or CAA records. Inspect DNSSEC/DS state before changing nameservers and
preserve any discovered services. Stop if the record sets below would
overwrite existing records.

```bash
dig NS queuetun.es
dig DS queuetun.es
az deployment group what-if -g QueueTunes \
  --template-file infra/modules/domain.bicep \
  --parameters domainName=queuetun.es frontendName=QueueTunesFrontend \
    frontendHostname=happy-ground-0d8a70103.4.azurestaticapps.net
```

The intended change is exactly a new public DNS zone, apex alias pointing
to the existing frontend resource, and `www` CNAME. Azure DNS has hosting
charges; no new app hosting is required. After explicit deployment approval:

```bash
az deployment group create -g QueueTunes --name queuetunes-domain-records \
  --mode Incremental --template-file infra/modules/domain.bicep \
  --parameters domainName=queuetun.es frontendName=QueueTunesFrontend \
    frontendHostname=happy-ground-0d8a70103.4.azurestaticapps.net
az network dns zone show -g QueueTunes -n queuetun.es --query nameServers -o json
```

In IONOS: **Domains → queuetun.es → Nameservers → Custom nameservers**.
Enter all four nameservers returned for **this zone**, not the portfolio's.
The domain registration remains at IONOS. If DNSSEC is active, coordinate
removal/transition of the old DS delegation with IONOS before the switch;
do not leave a stale DS record.

Verify public NS resolution and query each assigned server directly. Do not
advance until validating public resolvers agree and do not return SERVFAIL.
Nameserver propagation, not just Azure zone creation, is required.

## Domain stage 2: ownership and HTTPS

Start the apex ownership flow only after the DNS stage is deployed and
delegated. This imperative operation generates the service-issued token
and can leave the domain pending; Bicep subsequently owns the binding.

```bash
az staticwebapp hostname set -g QueueTunes -n QueueTunesFrontend \
  --hostname queuetun.es --validation-method dns-txt-token --no-wait
az staticwebapp hostname show -g QueueTunes -n QueueTunesFrontend \
  --hostname queuetun.es --query validationToken -o tsv
```

If no token is returned, inspect the domain status and use Azure's supported
**Custom domains → Add → TXT → Generate code** flow. Do not invent a token.
Use the exact record location shown by Azure; this module models an apex
`@` TXT record as in Microsoft's apex guide. If the service requests a
different location, update the model before applying it.

Create a local parameter JSON outside the repository with this structure,
substituting the **actual** Azure token:

```json
{
  "stage": "records",
  "validationToken": "ACTUAL_AZURE_TOKEN"
}
```

Preview and deploy the TXT record with the same domain-module commands,
adding `phase=@/absolute/path/to/domain-phase.json`. Keep the token in
subsequent deployments. A newly discovered apex TXT record must be preserved
in the model before submitting the complete TXT record set.

After verifying the TXT record publicly, change the local JSON's `stage`
to `bindings`. Preview and deploy again with that `phase` parameter.
Binding phase requires a nonempty token; `www` uses CNAME validation.
The Free frontend has enterprise edge disabled, so CNAME validation applies.
Azure provisions managed certificates.

```bash
az staticwebapp hostname list -g QueueTunes -n QueueTunesFrontend -o table
dig A queuetun.es
dig CNAME www.queuetun.es
curl -I https://queuetun.es
curl -I https://www.queuetun.es
```

Require both domains **Ready** and successful HTTPS without bypassing
certificate validation. Keep default-domain redirection off until login
and CORS are configured.

## Login, deployment, and default domain

### Single-user cutover (downtime acceptable)

For this project's initial cutover, a temporary login interruption is
acceptable. The backend already allows both new origins. Register
`https://queuetun.es` in the existing Spotify app, set the GitHub
`VITE_SPOTIFY_REDIRECT_URL` variable to that exact URL, and perform an
explicitly approved frontend deployment through the existing release
workflow. No secret rotation or backend URL change is needed.

Changing the GitHub variable alone does not rebuild the live app. Until
DNS delegation, domain bindings, managed HTTPS, and the default-domain
switch are complete, login may fail. Once both domains are HTTPS-ready,
set `queuetun.es` as default, refresh old tabs, and verify a fresh Spotify
login at the apex and through both alternate entry addresses. Do not
advertise the new address as live until those checks succeed.

### Same-origin transition (when avoiding a login interruption)

1. Read only `ALLOWED_ORIGINS` from the backend. Preserve the old Azure
   frontend origin and any other current values. Add `https://queuetun.es`
   and `https://www.queuetun.es` using `az webapp config appsettings set`
   with only that key; this CLI operation merges settings and may restart
   the backend. Obtain production-change approval first. Never log the
   command's full app-settings response; use `--output none`.
2. In the existing Spotify app dashboard, add exactly `https://queuetun.es`
   and `https://www.queuetun.es` to the redirect URI allowlist. Keep the old
   Azure URI during transition.
   Do not change the client ID or expose its secret.
3. For a transition build, temporarily remove the repository's
   `VITE_SPOTIFY_REDIRECT_URL` variable and any `Production` override after
   recording their previous values. The existing `resolveRedirectUri()`
   falls back to `window.location.origin` when unset. This keeps login
   callbacks on the origin holding their PKCE verifier while all three
   addresses still serve the app. Keep `VITE_BACKEND_URL` unchanged.
4. Obtain explicit approval and deploy the transition build. The redirect
   is baked into Vite: removing a variable alone does not change the live
   app. Reuse the exact-main-commit CI-gated frontend workflow; do not bypass
   its gate, add a trigger, or publish unrelated local edits.
5. Verify fresh login and callback completion separately through the Azure,
   apex, and www addresses before switching the default. Also check episode/
   song loading and Spotify Connect playback. Browser tokens do not migrate
   between origins; playback needs a Premium user and a Connect device.
6. In Azure **QueueTunesFrontend → Custom domains**, select `queuetun.es`
   and **Set default**. This supported portal operation is not represented
   by the custom-domain Bicep write schema. Confirm the default badge and
   verify redirects from both `www` and the generated Azure hostname,
   including paths and query strings. In-flight logins spanning this switch
   may need restarting; refresh old tabs and sign in again at the apex.
7. Only after canonical redirection works, set
   `gh variable set VITE_SPOTIFY_REDIRECT_URL --repo AntonioRib/queueTunes --body https://queuetun.es`
   and perform a second approved frontend deployment. Never deploy a fixed
   apex callback while other origins independently serve the app: the
   verifier stored on those origins would be missing at the apex. Verify
   fresh login through all three entry addresses again.
8. Only after successful cutover, change the hosted link in the root README
   to `https://queuetun.es/`. Do not advertise it as live before verification.

For rollback from the final fixed-callback build, first restore the
same-origin transition build through an approved deployment, then **Unset
default**. Keep all three Spotify/CORS entries while multiple origins serve
the app. Restoring only the old fixed Azure callback has the same
cross-origin verifier problem for users on the custom domains. Do not
abruptly delete the zone or switch nameservers back; retained DNS provides
an investigation path.

## References

- [Bicep what-if](https://learn.microsoft.com/en-us/azure/azure-resource-manager/bicep/deploy-what-if)
- [Azure DNS apex domains](https://learn.microsoft.com/en-us/azure/static-web-apps/apex-domain-azure-dns)
- [Custom domains](https://learn.microsoft.com/en-us/azure/static-web-apps/custom-domain-external)
- [Default domain](https://learn.microsoft.com/en-us/azure/static-web-apps/custom-domain-default)
- [IONOS custom nameservers](https://www.ionos.es/ayuda/dominios/usar-servidores-dns-propios/usar-servidores-dns-propios-para-un-dominio/)
