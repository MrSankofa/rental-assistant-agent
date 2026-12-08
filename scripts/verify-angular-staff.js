"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const BASE = "/staff-v3/";

function assert(condition,message) {
  if (!condition) {
    throw new Error(message);
  }
}

function hash(file) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}

function inventory(root) {

  assert(
    fs.existsSync(root),
    "Angular distribution missing"
  );

  const files = [];

  function visit(directory) {

    for (const item of fs.readdirSync(
      directory,{withFileTypes:true}
    )) {

      const full = path.join(directory,item.name);

      assert(
        !item.isSymbolicLink(),
        "Symbolic links are not allowed"
      );

      if (item.isDirectory()) {
        visit(full);
        continue;
      }

      assert(
        item.isFile(),
        "Unsupported distribution entry"
      );

      assert(
        !item.name.endsWith(".map"),
        "Source maps are not allowed"
      );

      assert(
        !item.name.startsWith("."),
        "Hidden distribution files are not allowed"
      );

      files.push({
        file:path.relative(root,full)
          .split(path.sep).join("/"),
        sha256:hash(full),
        bytes:fs.statSync(full).size
      });

    }

  }

  assert(
    fs.lstatSync(root).isDirectory() &&
    !fs.lstatSync(root).isSymbolicLink(),
    "Invalid distribution root"
  );

  visit(root);

  return files.sort(
    (a,b)=>a.file.localeCompare(b.file)
  );
}

function verifyDistribution(root) {

  const files = inventory(root);

  const names = new Set(
    files.map(file=>file.file)
  );

  assert(
    names.has("index.html"),
    "Angular index.html missing"
  );

  const html = fs.readFileSync(
    path.join(root,"index.html"),"utf8"
  );

  const bases = [
    ...html.matchAll(
      /<base\b[^>]*href=["']([^"']+)["'][^>]*>/gi
    )
  ];

  assert(
    bases.length === 1 &&
    bases[0][1] === BASE,
    "Incorrect Angular base href"
  );

  const refs = [];

  for (const match of html.matchAll(
    /<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi
  )) {
    refs.push(match[1]);
  }

  for (const match of html.matchAll(
    /<link\b[^>]*>/gi
  )) {

    const tag = match[0];

    const href = tag.match(
      /\bhref=["']([^"']+)["']/i
    )?.[1];

    if (
      href &&
      /\.(css|js|ico|png|svg|woff2)(?:[?#].*)?$/i
        .test(href)
    ) {
      refs.push(href);
    }

  }

  const assets = refs.map(ref=>{

    assert(
      !/^(?:[a-z]+:|\/\/)/i.test(ref),
      "External executable or linked asset"
    );

    const clean = ref.split(/[?#]/)[0];

    const relative = clean.startsWith(BASE)
      ? clean.slice(BASE.length)
      : clean;

    assert(
      relative.length > 0 &&
      !relative.startsWith("/") &&
      !relative.includes("\\") &&
      !relative.split("/").includes("..") &&
      !relative.includes("%"),
      "Unsafe Angular asset path"
    );

    assert(
      names.has(relative),
      "Referenced asset missing: "+relative
    );

    return relative;

  });

  assert(
    assets.some(asset=>
      /^main[-.].+\.js$/.test(asset)
    ),
    "Hashed Angular main bundle missing"
  );

  assert(
    assets.some(asset=>asset.endsWith(".css")),
    "Angular stylesheet missing"
  );

  return {
    baseHref:BASE,
    fileCount:files.length,
    assets:[...new Set(assets)].sort(),
    files
  };
}

function verifyMatch(source,target) {

  const built = verifyDistribution(source);
  const served = verifyDistribution(target);

  assert(
    JSON.stringify(built.files) ===
      JSON.stringify(served.files),
    "Served Angular distribution differs from build"
  );

  return served;
}

if (require.main === module) {

  try {

    const source =
      process.argv[2] ||
      "staff-ui/dist/staff-ui/browser";

    const target =
      process.argv[3] ||
      "public/staff-v3";

    const result = verifyMatch(source,target);

    console.log(
      JSON.stringify(result,null,2)
    );

    console.log("ANGULAR_BASE_HREF_PASS");
    console.log("ANGULAR_REFERENCED_ASSETS_PASS");
    console.log("ANGULAR_DISTRIBUTION_HASH_MATCH_PASS");

  } catch (error) {

    console.error(
      "ANGULAR_VERIFICATION_FAILED="+error.message
    );

    process.exitCode = 1;

  }

}

module.exports = {
  verifyDistribution,
  verifyMatch
};
