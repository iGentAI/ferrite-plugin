---
name: rsx-app-development
description: Build or change a Ferrite Rsx app with Rust page loaders, .rsx templates, actions and server-rendered routes. Use for ferrite rsx projects, including generated-file drift and starter tests.
---

# Build a Ferrite Rsx application

For an existing project, start in the directory containing `app/` and `rsx.toml` if present. Inspect its routes and access rules before changing them. Keep the current audience unless the owner asks to change it.

## Start a project

Use the released Ferrite CLI. For a new private app with managed sign-in, choose an unused directory name and run

```sh
ferrite rsx new my-app --with-tests
cd my-app
ferrite rsx check
ferrite test
```

Keep `--with-tests` on CLI 0.1.57. The bundled middleware tests need the test SDK even if you plan to replace the examples. For a customer product, add `--accounts customers` when creating the app. For a game that allows guests, use `--accounts players`. Choose `--public` only for an app intended to be public.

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

- Load page data in the route’s `data.rs`. Keep asynchronous work out of the template. Declare the stores and queues the app needs under `[services]` in `rsx.toml`.
- Put mutations in `actions.rs`. Check the caller’s access to the record on the server, validate the submitted fields and invalidate affected cached results. Test both a successful change and a refused request.
- For an optimistic update, verify that a rejected action restores the previous value. Reload after a successful action to confirm that the stored result matches the page.
- Leave the bundled runtime in `src/rsx/` and compiler output in `src/__rsx/` alone. Edit the source under `app/` and run `ferrite rsx sync`. If the compiler reports a hand-edited generated file, preserve the change and move it to the source before regenerating.

## Check the change

Run `ferrite rsx sync`, `ferrite rsx check` and `ferrite test`. Check the app’s own assertions separately from the bundled package tests. When source upload is authorized, run `ferrite check --remote` for hosted admission. For an authorized deployment, review `ferrite cost`, run `ferrite deploy` and verify the changed route at the returned URL with its intended sign-in policy.

See the [Rsx guide](https://docs.ferrite.cloud/developers/rsx/) for loader signatures, caching, live regions and the app-owned manifest option.
