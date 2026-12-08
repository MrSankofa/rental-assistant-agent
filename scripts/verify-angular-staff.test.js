"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const {
  verifyDistribution,
  verifyMatch
} = require("./verify-angular-staff");

let root;
let source;
let target;

function write(directory,file,content) {

  const full = path.join(directory,file);

  fs.mkdirSync(
    path.dirname(full),{recursive:true}
  );

  fs.writeFileSync(full,content);
}

function fixture(directory,base="/staff-v3/") {

  write(directory,"index.html",`
    <!doctype html>
    <html>
      <head>
        <base href="${base}">
        <link rel="stylesheet" href="styles-ABC.css">
      </head>
      <body>
        <script src="main-ABC.js" type="module"></script>
      </body>
    </html>
  `);

  write(
    directory,"main-ABC.js",
    "console.log('application');"
  );

  write(
    directory,"styles-ABC.css",
    "body { margin: 0; }"
  );

  write(
    directory,"media/logo.svg",
    "<svg></svg>"
  );

}

beforeEach(()=>{

  root = fs.mkdtempSync(
    path.join(os.tmpdir(),"angular-verification-")
  );

  source = path.join(root,"source");
  target = path.join(root,"target");

  fixture(source);
  fixture(target);

});

afterEach(()=>{

  fs.rmSync(root,{
    recursive:true,
    force:true
  });

});

test("accepts identical complete distributions",()=>{

  expect(
    verifyMatch(source,target).fileCount
  ).toBe(4);

});

test("rejects incorrect base href",()=>{

  fixture(target,"/");

  expect(
    ()=>verifyDistribution(target)
  ).toThrow("Incorrect Angular base href");

});

test("rejects a missing main bundle",()=>{

  fs.unlinkSync(
    path.join(target,"main-ABC.js")
  );

  expect(
    ()=>verifyDistribution(target)
  ).toThrow("Referenced asset missing");

});

test("rejects a stale main bundle",()=>{

  write(
    target,"main-ABC.js",
    "console.log('stale');"
  );

  expect(
    ()=>verifyMatch(source,target)
  ).toThrow("differs from build");

});

test("rejects unexpected stale distribution files",()=>{

  write(target,"main-OLD.js","old");

  expect(
    ()=>verifyMatch(source,target)
  ).toThrow("differs from build");

});

test("rejects source maps",()=>{

  write(target,"main-ABC.js.map","{}");

  expect(
    ()=>verifyDistribution(target)
  ).toThrow("Source maps");

});

test("rejects symbolic links",()=>{

  fs.symlinkSync(
    path.join(source,"main-ABC.js"),
    path.join(target,"linked.js")
  );

  expect(
    ()=>verifyDistribution(target)
  ).toThrow("Symbolic links");

});

test("rejects parent directory asset references",()=>{

  write(target,"index.html",`
    <base href="/staff-v3/">
    <script src="../main-ABC.js"></script>
  `);

  expect(
    ()=>verifyDistribution(target)
  ).toThrow("Unsafe Angular asset path");

});

test("rejects externally hosted executable assets",()=>{

  write(target,"index.html",`
    <base href="/staff-v3/">
    <script src="https://example.com/app.js"></script>
  `);

  expect(
    ()=>verifyDistribution(target)
  ).toThrow("External executable");

});

test("accepts nested local assets",()=>{

  expect(
    verifyDistribution(target).files
      .some(f=>f.file==="media/logo.svg")
  ).toBe(true);

});
