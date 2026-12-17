import test from "node:test";
import assert from "node:assert/strict";
import { assessToolGate,getSiteRule,normalizeSiteRules,setSiteRule } from "../lib/policy.js";
const pageUrl="https://www.example.org/path";
const rules=setSiteRule({},pageUrl,"full");
const gate=(input={})=>assessToolGate({
  tool:"click_element", pageUrl, preview:{target:{name:"提交订单"}},
  siteRules:rules,approvalMode:"all", ...input
});

test("full is explicit and isolated by exact origin",()=>{
  assert.deepEqual(normalizeSiteRules(rules),{"https://www.example.org":"full"});
  assert.equal(getSiteRule(rules,pageUrl),"full");
  assert.equal(getSiteRule(rules,"https://www.example.org/another?x=1"),"full");
  assert.ok(gate().fullAccess);
  for (const other of ["https://example.org","https://help.example.org","http://www.example.org","https://www.example.org:8443","https://www.example.org.evil.test/"]) {
    assert.equal(gate({pageUrl:other}).required,true);
  }
  assert.deepEqual(normalizeSiteRules({"example.org":"full","https://example.org/path":"full","file:///":"full"}),{});
});

test("full overrides both sensitive and all only on same-origin actions",()=>{
  for (const approvalMode of ["sensitive","all"]) {
    assert.equal(gate({approvalMode}).required,false);
    assert.equal(gate({approvalMode,tool:"press_key",args:{key:"Enter"}}).required,false);
    assert.equal(gate({approvalMode,tool:"type_text",args:{text:"x",submit:true}}).required,false);
    assert.equal(gate({approvalMode,preview:{target:{name:"提交订单",destination:"https://pay.example.org"}}}).required,true);
  }
  assert.equal(gate({tool:"go_back"}).required,true);
  assert.equal(gate({tool:"navigate",args:{url:"www.example.org/start"}}).required,false);
  assert.equal(gate({tool:"navigate",args:{url:"//example.org/start"}}).required,true);
});

test("blocked and ask destinations remain enforced for navigation, links and forms",()=>{
  const siteRules={...rules,"private.test":"block","ask.test":"ask"};
  for (const url of ["//private.test/","private.test/path","https://private.test/path"]) {
    assert.ok(gate({tool:"open_tab",siteRules,args:{url},approvalMode:"auto"}).blocked);
  }
  assert.ok(gate({siteRules,preview:{target:{href:"https://private.test/"}}}).blocked);
  assert.ok(gate({tool:"type_text",args:{submit:true},siteRules,preview:{target:{form_action:"https://private.test/"}}}).blocked);
  const asked=gate({siteRules,preview:{target:{destination:"https://ask.test/"}},approvalMode:"auto"});
  assert.equal(asked.required,true);
  assert.equal(asked.allowSite,false);
});

test("revocation restores global confirmation and blocked rules win",()=>{
  const revoked=setSiteRule(rules,pageUrl,"allow");
  assert.deepEqual(revoked,{});
  assert.equal(gate({siteRules:revoked}).required,true);
  assert.equal(gate({siteRules:{...rules,"example.org":"block"}}).blocked,true);
  assert.equal(gate({siteRules:setSiteRule(rules,pageUrl,"block")}).blocked,true);
});
