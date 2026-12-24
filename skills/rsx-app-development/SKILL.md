---
name: rsx-app-development
description: Build or change a Ferrite Rsx app with Rust page loaders, .rsx templates, actions and server-rendered routes. Use for ferrite rsx projects, including generated-file drift and starter tests.
---

# Build a Ferrite Rsx application

Rsx is a server-rendered application framework for Rust on Ferrite, with file-based routes, compiled `.rsx` templates, cached data loaders, actions and live regions. The data services an application uses are declared in `rsx.toml`.

For an existing project, start in the directory containing `app/` and `rsx.toml` if present. Inspect its routes and access rules before changing them. Keep the current audience unless the owner asks to change it.

## Start a project

For a new private app with managed sign-in, choose an unused directory name and run

```sh
ferrite rsx new my-app --with-tests
cd my-app
ferrite rsx check
ferrite test
```

`--with-tests` adds the test SDK that the bundled middleware tests use, so keep it even if you plan to replace the examples. For a customer product, add `--accounts customers` when creating the app. For a game that allows guests, use `--accounts players`. Choose `--public` for an app that anyone may open.

## Add a page

Create `app/help/page.rsx` to serve `/help`. Start with a page whose content you can check in the browser.

```html
<section>
  <h1>Help</h1>
  <p><a href="/">Return to the home page</a></p>
</section>
```

Run `ferrite dev` and open the printed URL with `/help` appended. Follow the link and reload the home page. Use the starter’s `app/hello/[name]/` route as a working example for a path parameter. Put shared navigation in `app/layout.rsx` and keep its `<Children />` slot.

## Connect data and actions

- Load page data in the route’s `data.rs`. The template receives the finished data. Declare the stores and queues the app needs under `[services]` in `rsx.toml`.
- Put mutations in `actions.rs`. Check the caller’s access to the record on the server, validate the submitted fields and invalidate affected cached results. Test a successful change and a request from someone without access.
- For an optimistic update, verify that a rejected action restores the previous value. Reload after a successful action to confirm that the stored result matches the page.
- Edit the source under `app/` and run `ferrite rsx sync`, which writes `src/__rsx/`; the bundled runtime lives in `src/rsx/`. If the compiler reports a hand-edited generated file, copy that change into the source under `app/` before you regenerate.

## Check the change

Run `ferrite rsx sync`, `ferrite rsx check` and `ferrite test`. Check the app’s own assertions separately from the bundled package tests. With the owner's go-ahead to upload the source, run `ferrite check --remote` for hosted admission. With their go-ahead to deploy, review `ferrite cost`, run `ferrite deploy` and open the changed route at the returned URL, signed in and signed out.

Before a big change to a live app, run `ferrite fork <copy>` and try it on a clone, which runs the deployed version on a consistent snapshot of the app's data.

See the [Rsx guide](https://docs.ferrite.cloud/developers/rsx/) for loader signatures, caching, live regions and the app-owned manifest option.
