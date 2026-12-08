const command = process.argv[2]
const applicationName = process.argv[3]
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
const apiToken = process.env.CLOUDFLARE_API_TOKEN
const apiBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/access/apps`
const previewNamePattern = /^libroo-preview-pr-\d+$/

if (!accountId || !apiToken) {
  throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required')
}

async function cloudflareRequest(path = '', options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      'Authorization': `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
      ...options.headers
    }
  })
  const body = await response.json()

  if (!response.ok || !body.success) {
    const details = body.errors?.map(error => error.message).join('; ')
      || `${response.status} ${response.statusText}`
    throw new Error(`Cloudflare Access API request failed: ${details}`)
  }

  return body
}

async function listApplications() {
  const applications = []
  let page = 1

  while (true) {
    const body = await cloudflareRequest(`?page=${page}&per_page=100`)
    applications.push(...body.result)
    if (!body.result_info || page >= body.result_info.total_pages) {
      return applications
    }
    page += 1
  }
}

async function readPreviewAudience() {
  const appId = process.env.CLOUDFLARE_PREVIEW_ACCESS_APP_ID
  const workerId = process.env.CLOUDFLARE_PREVIEW_WORKER_ID
  if (!appId || !workerId) {
    throw new Error('CLOUDFLARE_PREVIEW_ACCESS_APP_ID and CLOUDFLARE_PREVIEW_WORKER_ID are required')
  }

  const workerResponse = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/workers/${encodeURIComponent(workerId)}`,
    {
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${apiToken}` }
    }
  )
  const worker = await workerResponse.json()
  if (!workerResponse.ok || !worker.success || worker.result?.name !== 'libroo-production') {
    throw new Error('CLOUDFLARE_PREVIEW_WORKER_ID must identify the existing libroo-production Worker')
  }

  const { result: application } = await cloudflareRequest(`/${encodeURIComponent(appId)}`)
  if (
    application.type !== 'self_hosted'
    || application.destinations?.length !== 1
    || application.destinations[0].type !== 'preview_worker'
    || application.destinations[0].worker_id !== workerId
    || !application.aud
  ) {
    throw new Error('The Access application must protect only Previews of the configured Worker')
  }

  process.stdout.write(application.aud)
}

async function deleteApplication() {
  if (!previewNamePattern.test(applicationName)) {
    throw new Error(`Unsafe preview Access application name: ${applicationName}`)
  }

  const matching = (await listApplications())
    .filter(application => application.name === applicationName)
  for (const application of matching) {
    await cloudflareRequest(`/${application.id}`, { method: 'DELETE' })
  }

  process.stdout.write(JSON.stringify({
    name: applicationName,
    deleted: matching.length
  }))
}

async function listPreviewApplications() {
  const applications = (await listApplications())
    .filter(application => previewNamePattern.test(application.name))
    .map(application => ({
      id: application.id,
      name: application.name,
      domain: application.domain,
      audience: application.aud
    }))
  process.stdout.write(JSON.stringify(applications))
}

switch (command) {
  case 'preview-audience':
    await readPreviewAudience()
    break
  case 'delete':
    await deleteApplication()
    break
  case 'list':
    await listPreviewApplications()
    break
  default:
    throw new Error('Usage: access-app.mjs <preview-audience|delete|list> [name]')
}
