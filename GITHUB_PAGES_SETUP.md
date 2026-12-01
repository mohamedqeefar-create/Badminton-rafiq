# Publish on GitHub Pages

The static app is ready in `docs/index.html`. GitHub Pages will serve the same URL after each push to `main`.

## 1. Create the GitHub repository

1. Sign in to GitHub.
2. Open https://github.com/new.
3. Create a public repository, for example `feathers-club`.
4. Do not initialize it with a README, `.gitignore`, or license.

## 2. Connect this folder and push

Run these commands from this project folder:

```bash
git remote add origin https://github.com/YOUR_USERNAME/feathers-club.git
git push -u origin main
```

Replace `YOUR_USERNAME` with your GitHub username. When prompted, sign in through the browser or use a GitHub personal access token for HTTPS authentication.

## 3. Enable GitHub Pages

1. Open the repository on GitHub.
2. Go to **Settings** > **Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select **main** and **/docs**.
5. Click **Save**.

Your link will normally be:

```text
https://YOUR_USERNAME.github.io/feathers-club/
```

Deployment usually takes one to two minutes.

## 4. Publish later edits

Whenever `docs/index.html` or other static app files change:

```bash
git add docs/index.html
git commit -m "Update Feathers app"
git push
```

GitHub Pages updates the link. It may take a minute and a browser refresh or private-window check may be needed.

## Important data behavior

`docs/index.html` is published as a read-only public copy. It hides editing controls, blocks save/reset/payment mutations, and shows a Read-only public view banner. Data currently shown must be embedded in `docs/index.html`'s seed or data; GitHub Pages does not synchronize browser-local edits between devices.

For live editing visible on every device, keep the editable source in `new theme rafiq.html` and connect the app to the Render API and a database. Static Pages hosting alone cannot synchronize member payments or localStorage data.
