import assert from "node:assert/strict";
import test from "node:test";
import { actionIdentity, IdentityError } from "../src/rovo/context";

const cloudId = "11111111-1111-4111-8111-111111111111";
const otherCloudId = "22222222-2222-4222-8222-222222222222";

test("Rovo action identity accepts standard Forge function context principal", () => {
  const who = actionIdentity(
    {principal: {accountId: "712020:abc"}, installContext: "ari:cloud:jira::site/11111111-1111-4111-8111-111111111111"},
    [{cloudId}]
  );
  assert.deepEqual(who, {accountId: "712020:abc", cloudId});
});

test("Rovo action identity accepts resolver-style accountId context", () => {
  const who = actionIdentity({accountId: "712020:abc", cloudId}, [{cloudId}]);
  assert.deepEqual(who, {accountId: "712020:abc", cloudId});
});

test("Rovo action identity rejects missing identity", () => {
  assert.throws(() => actionIdentity({installContext: "x"}, [{cloudId}]), IdentityError);
  assert.throws(() => actionIdentity({}, [{cloudId}]), IdentityError);
  assert.throws(() => actionIdentity(null, [{cloudId}]), IdentityError);
});

test("Rovo action identity rejects mismatched or ambiguous sites", () => {
  assert.throws(() => actionIdentity({principal: {accountId: "712020:abc"}, cloudId: otherCloudId}, [{cloudId}]), IdentityError);
  assert.throws(() => actionIdentity({principal: {accountId: "712020:abc"}}, [{cloudId}, {cloudId: otherCloudId}]), IdentityError);
  assert.throws(() => actionIdentity({principal: {accountId: "712020:abc"}}, []), IdentityError);
});
