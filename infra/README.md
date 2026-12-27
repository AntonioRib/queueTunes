# Azure infrastructure

Bicep models the existing QueueTunes Azure resources; it does not deploy
application code. Application releases use the CI-gated GitHub workflows.

## Resources

| Resource | Configuration |
| --- | --- |
| Backend | Linux App Service, Node 24 |
| Frontend | Static Web App |
| Domain | Custom apex domain, with `www` and the Azure hostname redirecting to it |
| DNS | Azure DNS apex alias and `www` CNAME |
| Monitoring | Application Insights and backend console logs in the existing Log Analytics workspace |
| Deployment identity | Managed identity and GitHub `Production` federation, with backend-scoped access |

`main.bicep` models the hosting, monitoring, and identity baseline.
`modules/domain.bicep` models DNS records and custom-domain bindings and can
also be deployed separately. The baseline defaults to `domainStage: 'none'`.

## Azure Portal dashboard

Do not upload the [Episode health template](dashboards/episode-health.json.template)
directly. Azure does not replace `__SUBSCRIPTION_ID__` and tiles can return 404.
From the repo root, with the QueueTunes subscription selected in Azure CLI:

```sh
subscription=$(az account show --query id -o tsv) &&
  test -n "$subscription" &&
  sed "s/__SUBSCRIPTION_ID__/$subscription/g" infra/dashboards/episode-health.json.template > infra/dashboards/episode-health.local.json
```

In Azure Portal, use **Dashboard → Upload** with `infra/dashboards/episode-health.local.json`
in the same directory and subscription as the QueueTunes resources. Keep both
files locally; only the template belongs in Git. The generated `*.local.json`
copy is ignored. Uploading does not configure telemetry. If tiles show
404, check that the portal account can open both `queuetunes-logs` and
`QueueTunesFrontend` directly and that the subscription filter includes them.

The picker charts use `AppEvents`. The [monitoring module](modules/monitoring.bicep)
defines `queuetunes-console-to-logs` on the backend App Service. It sends all
console output, including the episode summaries, to `AppServiceConsoleLogs`
in `monitoring.workspaceResourceId`. It does not export HTTP request logs or
metrics. Adding the setting restarts the app and ingestion may incur charges.

After deployment, refresh the episode picker and check `AppServiceConsoleLogs`
for `episodeBatch` in `ResultDescription` from the backend resource. Allow for
ingestion delay. Blank charts are not zeroes.
For startup comparisons, include the last successful save before restart
in the selected time range. See the [runbook](../docs/runbook.md) for metrics.

## Deployment

Infrastructure changes are applied locally with Azure CLI, not by CI. Copy
`example.bicepparam` to `production.local.bicepparam` if it does not exist,
then fill in the existing resource names, workspace resource ID, and identity
IDs. The local parameter file is ignored by Git; do not deploy the example or
publish production parameters or compiled parameter JSON.

Select the intended subscription and set `RESOURCE_GROUP` to the existing
resource group name, then compile, validate, and preview:

```bash
az account show --query '{subscription:name,state:state}' -o json
RESOURCE_GROUP='<existing-resource-group>'
az bicep build --file infra/main.bicep --stdout > /dev/null
az bicep build-params --file infra/production.local.bicepparam --stdout > /dev/null
az deployment group validate -g "$RESOURCE_GROUP" --parameters infra/production.local.bicepparam
az deployment group what-if -g "$RESOURCE_GROUP" --parameters infra/production.local.bicepparam
```

CI compiles the template and example parameters but does not check Azure
permissions, live drift, or deployment safety. Review the what-if for
unexpected changes, especially deletions, configuration, identity access,
runtime, and cost. Verify the existing principal and role assignment IDs.
After explicit approval, apply the same reviewed files in incremental mode:

```bash
az deployment group create -g "$RESOURCE_GROUP" --name queuetunes-baseline \
  --mode Incremental --parameters infra/production.local.bicepparam
```

Verify the resulting resources and application behavior. Never use complete
deployment mode or delete-on-unmanage deployment stacks.

## Boundaries

- **Frontend adoption is blocked:** leave `adoptFrontend` false until a reviewed
  what-if preserves the existing deployment policy and other unsupported
  frontend properties. Do not ignore unexplained deletions.
- **App settings and secrets are not managed by Bicep.** Preserve the complete
  existing collections; use a single-setting merge for changes such as
  `ALLOWED_ORIGINS`, suppress the command output, and verify afterward.
- **Domain changes require a separate review.** Preserve existing DNS records,
  DNSSEC delegation, and the Azure-issued validation token when managing the
  domain module. Do not resubmit bindings or replace TXT records without
  checking the live state and the what-if.
- Domain registrar delegation, Spotify redirect allowlisting, GitHub environment settings,
  and the Static Web App default-domain selection are managed outside Bicep.
  Spotify's redirect URI is baked into the frontend build; changing it requires
  an approved deployment. Browser login state does not transfer across origins.

See the [development runbook](../docs/runbook.md) for application checks and
[Azure's custom-domain documentation](https://learn.microsoft.com/en-us/azure/static-web-apps/custom-domain-external)
for domain management.
