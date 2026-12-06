"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  isAngularStaffPath,
  resolveAngularStaffAsset,
  serveAngularStaffAsset
} = require("./angularStaffAssets");

describe("Private Angular staff assets", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(
      path.join(os.tmpdir(),"angular-staff-")
    );

    fs.writeFileSync(
      path.join(root,"index.html"),
      "<html>Angular staff</html>"
    );

    fs.writeFileSync(
      path.join(root,"main-ABC123.js"),
      "console.log('fixture');"
    );

    fs.writeFileSync(
      path.join(root,"main.js.map"),
      "{}"
    );
  });

  afterEach(() => {
    fs.rmSync(root,{recursive:true,force:true});
  });

  function response() {
    return {
      writeHead:jest.fn(),
      end:jest.fn()
    };
  }

  test("recognizes only dedicated staff-v3 paths", () => {
    expect(isAngularStaffPath("/staff-v3")).toBe(true);
    expect(isAngularStaffPath("/staff-v3/")).toBe(true);
    expect(isAngularStaffPath("/staff-v3/main.js")).toBe(true);
    expect(isAngularStaffPath("/")).toBe(false);
    expect(isAngularStaffPath("/staff")).toBe(false);
    expect(isAngularStaffPath("/staff-v30")).toBe(false);
  });

  test("resolves Angular index", () => {
    expect(
      resolveAngularStaffAsset(root,"/staff-v3/")
    ).toMatchObject({
      file:path.join(root,"index.html"),
      contentType:"text/html; charset=utf-8"
    });
  });

  test("resolves compiled JavaScript", () => {
    expect(
      resolveAngularStaffAsset(
        root,"/staff-v3/main-ABC123.js"
      )
    ).toMatchObject({
      contentType:"application/javascript; charset=utf-8"
    });
  });

  test("redirects to canonical trailing slash", () => {
    expect(
      resolveAngularStaffAsset(root,"/staff-v3")
    ).toEqual({redirect:"/staff-v3/"});
  });

  test.each([
    "/staff-v3/../server.js",
    "/staff-v3/%2e%2e%2fserver.js",
    "/staff-v3/main.js.map",
    "/staff-v3/package.json",
    "/staff-v3/.env",
    "/staff-v3/nested/main.js",
    "/staff-v3/missing.js"
  ])("rejects disallowed asset %s",pathname => {
    expect(
      resolveAngularStaffAsset(root,pathname)
    ).toBeNull();
  });

  test("does not follow symbolic links", () => {
    fs.symlinkSync(
      path.join(root,"main-ABC123.js"),
      path.join(root,"linked.js")
    );

    expect(
      resolveAngularStaffAsset(
        root,"/staff-v3/linked.js"
      )
    ).toBeNull();
  });

  test.each([
    [false,true,"GET"],
    [true,false,"GET"],
    [true,true,"POST"]
  ])("rejects unauthorized route configuration",
    (privateStaffMode,enabled,method) => {

      const res=response();

      expect(serveAngularStaffAsset({
        req:{method},
        res,
        pathname:"/staff-v3/",
        root,
        privateStaffMode,
        enabled
      })).toBe(true);

      expect(res.writeHead.mock.calls[0][0])
        .toBe(404);
    }
  );

  test("leaves unrelated application routes untouched", () => {
    const res=response();

    expect(serveAngularStaffAsset({
      req:{method:"GET"},
      res,
      pathname:"/staff",
      root,
      privateStaffMode:true,
      enabled:true
    })).toBe(false);

    expect(res.writeHead).not.toHaveBeenCalled();
  });

  test("uses safe canonical redirect", () => {
    const res=response();

    expect(serveAngularStaffAsset({
      req:{method:"GET"},
      res,
      pathname:"/staff-v3",
      root,
      privateStaffMode:true,
      enabled:true
    })).toBe(true);

    expect(res.writeHead).toHaveBeenCalledWith(
      308,
      expect.objectContaining({
        Location:"/staff-v3/"
      })
    );
  });
});
