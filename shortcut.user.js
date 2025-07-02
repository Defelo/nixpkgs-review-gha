// ==UserScript==
// @name        nixpkgs-review-gha
// @match       https://github.com/*
// @homepageURL https://github.com/Defelo/nixpkgs-review-gha
// @downloadURL https://raw.githubusercontent.com/Defelo/nixpkgs-review-gha/refs/heads/private/shortcut.user.js
// @run-at      document-idle
// ==/UserScript==

const user = document.querySelector("header.GlobalNav button[data-login]")?.getAttribute("data-login") ?? null;

const repo = user ? `${user}/nixpkgs-review-gha` : null;

const reviewDefaults = ({
  title,
  commits,
  labels,
  author,
  authoredByMe,
  targetBranch,
  hasLinuxRebuilds,
  hasDarwinRebuilds,
  state,
}) => {
  const darwinSandboxFalseList = ["miniserve"];

  const testMap = [
    [["radicle-native-ci", "radicle-job"], "nixosTests.radicle-ci-broker"],
    [["python3Packages.symbolic"], "nixosTests.glitchtip"],
  ];

  const skipMap = [[["taplo"], "servo"]];

  const pkgsChanged = new Set(
    commits.map(x => /^([a-zA-Z0-9._-]+):/.exec(x.subject)?.[1]).filter(x => x && x != "treewide"),
  );
  const anyPkgsChanged = pkgs => !!pkgsChanged.intersection(new Set(pkgs)).size;

  const extraPkgs = new Set(testMap.filter(([pkgs]) => anyPkgsChanged(pkgs)).map(([, test]) => test));

  const skipPkgs = new Set(
    skipMap.filter(([pkgs, skip]) => anyPkgsChanged(pkgs) && !anyPkgsChanged([skip])).map(([, skip]) => skip),
  );

  const darwinSandbox = anyPkgsChanged(darwinSandboxFalseList) ? "false" : "relaxed";
  const hasRebuilds = hasLinuxRebuilds || hasDarwinRebuilds;
  const targetsStableRelease = targetBranch.match(/-\d\d\.\d\d$/);

  return {
    branch: "private",
    "x86_64-linux": !hasRebuilds || hasLinuxRebuilds,
    "aarch64-linux": !hasRebuilds || hasLinuxRebuilds,
    "x86_64-darwin": "no",
    "aarch64-darwin": !hasRebuilds || hasDarwinRebuilds ? `yes_sandbox_${darwinSandbox}` : "no",
    // "riscv64-linux": false,
    "extra-args": []
      .concat([...extraPkgs].map(pkg => `-a ${pkg}`))
      .concat([...skipPkgs].map(pkg => `--skip-package ${pkg}`))
      .join(" "),
    // "push-to-cache": true,
    // "upterm": false,
    // "post-result": true,
    // "on-success": "nothing",
  };
};

const prTrackers = [
  { name: "nixpk.gs", toUrl: pr => `https://nixpk.gs/pr-tracker.html?pr=${pr}` },
  { name: "ocfox.me", toUrl: pr => `https://nixpkgs-tracker.ocfox.me/?pr=${pr}` },
];

const sleep = duration => new Promise(resolve => setTimeout(resolve, duration));
const query = async (doc, sel) => {
  await sleep(0);
  while (true) {
    const elem = doc.querySelector(sel);
    if (elem !== null) return elem;
    await sleep(100);
  }
};

const getPrDetails = pr => {
  const title = document.querySelector(
    "div[data-component=TitleArea] span[data-component=Text], bdi.js-issue-title.markdown-title",
  ).innerText;
  const targetBranch = document
    .querySelector("[data-component=PH_Title] a[data-component=BranchName]")
    .innerText.replace(/^NixOS:/, "");
  const commits = [...document.querySelectorAll(".TimelineItem-body a.markdown-title[href*='/commits/']")].flatMap(
    ({ title, href }) => {
      const match = /\/NixOS\/nixpkgs\/pull\/(\d+)\/commits\/([0-9a-f]+)$/i.exec(href);
      return match === null || match[1] !== pr
        ? []
        : [
            {
              commit_id: match[2],
              subject: title.split("\n")[0],
              description: title,
            },
          ];
    },
  );
  const labels = [...document.querySelectorAll("div.js-issue-labels > a")].map(x => x.innerText);
  const author = document.querySelector(".js-discussion > :first-child a.author").href.split("/").at(-1);
  const authoredByMe = author === user;
  const hasLinuxRebuilds = !labels.some(l => /rebuild-linux: 0$/.test(l));
  const hasDarwinRebuilds = !labels.some(l => /rebuild-darwin: 0$/.test(l));
  const state = document
    .querySelector("div[data-component=TitleArea] div[data-component=PH_LeadingVisual] span, span.State")
    .innerText.trim()
    .toUpperCase();

  return {
    title,
    commits,
    labels,
    author,
    authoredByMe,
    targetBranch,
    hasLinuxRebuilds,
    hasDarwinRebuilds,
    state,
  };
};

const setupActionsPage = async () => {
  const match = /^https:\/\/github.com\/([^/]+\/[^/]+)\/actions\/workflows\/review.yml#dispatch:(.*)$/.exec(
    location.href,
  );
  if (match === null || match[1] !== repo) return;

  const inputs = new URLSearchParams(match[2]);
  history.replaceState(history.state, "", location.pathname + location.search);

  (
    await query(
      document,
      'details > summary.btn, react-app.loaded [data-component="PH_Actions"] button[data-variant="primary"]',
    )
  ).click();
  await query(document, ':is(details .workflow-dispatch, [role="dialog"]) [name="inputs[pr]"]');

  const setBranch = async branch => {
    await query(document, 'details .workflow-dispatch, [role="dialog"]');
    const newRefPickerBtn = document.querySelector("[role=dialog] button[id^=ref-picker-]");
    if (newRefPickerBtn) {
      newRefPickerBtn.click();
      await query(document, "ul#branches");
      [...document.querySelectorAll("ul#branches > li")]
        .find(x => x.querySelector('[data-component="ActionList.Item.Label"] div div div').innerText === branch)
        .click();
      do {
        await sleep(100);
      } while (document.querySelector('[role="dialog"] [aria-busy=true]'));
    } else {
      (await query(document, "details .workflow-dispatch")).classList.add("old-branch");
      document.querySelector("details .workflow-dispatch .branch-selection > details > summary").click();
      (await query(document, `ref-selector[type=branch] button[value="${branch}"]`)).click();
      while ((await query(document, "details .workflow-dispatch")).classList.contains("old-branch")) await sleep(100);
    }
  };

  const setInput = (name, value) => {
    const selector = `:is(details .workflow-dispatch, [role="dialog"]) [name='inputs[${name}]']`;
    const input = document.querySelector(`${selector}:not([type=hidden])`);

    if (!input) {
      alert(`workflow_dispatch input '${name}' does not exist`);
      return;
    }

    if (input.type === "checkbox") {
      if (!["true", "false"].includes(value)) {
        alert(`workflow_dispatch input '${name}' expects a boolean ('true' or 'false) but is set to '${value}'`);
        return;
      }
      input.checked = value === "true";
    } else {
      input.value = value;
    }
  };

  const branch = inputs.get("branch");
  if (branch) await setBranch(branch);

  [...inputs].filter(([name]) => name !== "branch").forEach(([name, value]) => setInput(name, value));

  document.querySelector('details .workflow-dispatch button[type=submit], [role="dialog"] button[type=submit]').focus();
};

const setupPrPage = async () => {
  const match = /^https:\/\/github.com\/NixOS\/nixpkgs\/pull\/(\d+)([?#].*)?$/i.exec(location.href);
  if (match === null) return;

  const pr = match[1];
  const actions = await query(document, "div[data-component=PH_Actions], .gh-header-show .gh-header-actions");

  if (actions.querySelector(".run-nixpkgs-review") === null && repo) {
    const btn = document.createElement("button");
    btn.classList.add("Button", "Button--secondary", "Button--small", "run-nixpkgs-review");
    btn.innerText = "Run nixpkgs-review";
    actions.prepend(btn);
    btn.onclick = () => {
      const params = new URLSearchParams({ ...reviewDefaults(getPrDetails(pr)), pr });
      window.open(`https://github.com/${repo}/actions/workflows/review.yml#dispatch:${params}`);
    };
  }

  const { hasLinuxRebuilds, hasDarwinRebuilds, state } = getPrDetails(pr);
  if ((!hasLinuxRebuilds && !hasDarwinRebuilds) || state == "MERGED") {
    actions.querySelector(".run-nixpkgs-review").setAttribute("aria-disabled", true);
  }

  if (actions.querySelector(".goto-pr-tracker") === null) {
    for (const { name, toUrl } of prTrackers) {
      const btn = document.createElement("button");
      btn.classList.add("Button", "Button--secondary", "Button--small", "goto-pr-tracker");
      btn.innerText = prTrackers.length === 1 ? "PR Tracker" : `PR Tracker (${name})`;
      actions.prepend(btn);
      btn.onclick = () => {
        window.open(toUrl(pr));
      };
    }
  }
};

new MutationObserver(setupPrPage).observe(document, { subtree: true, childList: true });

setupActionsPage();
setupPrPage();
