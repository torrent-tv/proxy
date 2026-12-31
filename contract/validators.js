// Generated from asyncapi.json (AsyncAPI 3.1.0) by scripts/build-contract-validators.mjs. Do not edit.
// Holds code of Ajv 8.20.0, Copyright (c) 2015-2021 Evgeny Poberezkin, MIT license.

// contract/asyncapi.json
var check0 = validate10;
var pattern0 = new RegExp("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", "u"), pattern1 = new RegExp("^/(viewers|proxies|servers|threads)/([A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2})+$", "u");
function validate13(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.specversion === void 0 && (missing0 = "specversion") || data.id === void 0 && (missing0 = "id") || data.source === void 0 && (missing0 = "source") || data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate13.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "specversion" || key0 === "id" || key0 === "source" || key0 === "type" || key0 === "subject" || key0 === "causationid" || key0 === "data")) {
            return validate13.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.specversion !== void 0) {
            let _errs2 = errors;
            if (data.specversion !== "1.0")
              return validate13.errors = [{ instancePath: instancePath + "/specversion", schemaPath: "#/properties/specversion/const", keyword: "const", params: { allowedValue: "1.0" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.id !== void 0) {
              let data1 = data.id, _errs3 = errors;
              if (errors === errors)
                if (typeof data1 == "string") {
                  if (!pattern0.test(data1))
                    return validate13.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
                } else
                  return validate13.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.source !== void 0) {
                let data2 = data.source, _errs6 = errors;
                if (errors === _errs6)
                  if (typeof data2 == "string") {
                    if (!pattern1.test(data2))
                      return validate13.errors = [{ instancePath: instancePath + "/source", schemaPath: "#/properties/source/pattern", keyword: "pattern", params: { pattern: "^/(viewers|proxies|servers|threads)/([A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2})+$" } }], !1;
                  } else
                    return validate13.errors = [{ instancePath: instancePath + "/source", schemaPath: "#/properties/source/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs6 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.type !== void 0) {
                  let _errs8 = errors;
                  if (typeof data.type != "string")
                    return validate13.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/type", keyword: "type", params: { type: "string" } }], !1;
                  var valid0 = _errs8 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.subject !== void 0) {
                    let data4 = data.subject, _errs10 = errors;
                    if (errors === errors)
                      if (typeof data4 == "string") {
                        if (!pattern0.test(data4))
                          return validate13.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
                      } else
                        return validate13.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
                    var valid0 = _errs10 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0)
                    if (data.causationid !== void 0) {
                      let data5 = data.causationid, _errs13 = errors;
                      if (errors === errors)
                        if (typeof data5 == "string") {
                          if (!pattern0.test(data5))
                            return validate13.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
                        } else
                          return validate13.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
                      var valid0 = _errs13 === errors;
                    } else
                      var valid0 = !0;
                }
              }
            }
          }
        }
      }
    } else
      return validate13.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate13.errors = vErrors, errors === 0;
}
function validate12(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.link.ping")
            return validate12.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.link.ping" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate12.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate12.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                    for (let key0 in data3) {
                      return validate12.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/link.ping/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  else
                    return validate12.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/link.ping/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate12.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate12.errors = vErrors, errors === 0;
}
function validate10(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate12(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate12.errors : vErrors.concat(validate12.errors), errors = vErrors.length), validate10.errors = vErrors, errors === 0;
}
var check1 = validate16;
function validate19(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sentAt === void 0 && (missing0 = "sentAt"))
        return validate19.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sentAt" || key0 === "seq")) {
            return validate19.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sentAt !== void 0) {
            let data0 = data.sentAt, _errs2 = errors;
            if (!(typeof data0 == "number" && isFinite(data0)))
              return validate19.errors = [{ instancePath: instancePath + "/sentAt", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.seq !== void 0) {
              let data1 = data.seq, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate19.errors = [{ instancePath: instancePath + "/seq", schemaPath: "#/properties/seq/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number" && isFinite(data1) && (data1 < 1 || isNaN(data1)))
                return validate19.errors = [{ instancePath: instancePath + "/seq", schemaPath: "#/properties/seq/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate19.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate19.errors = vErrors, errors === 0;
}
function validate17(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.link.probe")
            return validate17.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.link.probe" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate17.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate17.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate19(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate19.errors : vErrors.concat(validate19.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate17.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate17.errors = vErrors, errors === 0;
}
function validate16(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate17(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate17.errors : vErrors.concat(validate17.errors), errors = vErrors.length), validate16.errors = vErrors, errors === 0;
}
var check2 = validate22;
function validate25(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let _errs1 = errors;
      for (let key0 in data)
        if (key0 !== "sentAt") {
          return validate25.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
          break;
        }
      if (_errs1 === errors && data.sentAt !== void 0) {
        let data0 = data.sentAt;
        if (!(typeof data0 == "number" && isFinite(data0)))
          return validate25.errors = [{ instancePath: instancePath + "/sentAt", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
      }
    } else
      return validate25.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate25.errors = vErrors, errors === 0;
}
function validate23(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate23.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.link.echo")
            return validate23.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.link.echo" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate23.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              validate25(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate25.errors : vErrors.concat(validate25.errors), errors = vErrors.length);
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate23.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate23.errors = vErrors, errors === 0;
}
function validate22(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate23(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate23.errors : vErrors.concat(validate23.errors), errors = vErrors.length), validate22.errors = vErrors, errors === 0;
}
var check3 = validate28;
var schema29 = { type: "object", additionalProperties: !1, required: ["seen", "seenAt", "sentAt", "report"], properties: { seen: { type: "object", additionalProperties: !1, properties: { proxy: { type: "integer", minimum: 1 }, "proxy-fast": { type: "integer", minimum: 1 }, "proxy-control": { type: "integer", minimum: 1 } } }, seenAt: { type: "object", additionalProperties: !1, properties: { proxy: { $ref: "#/components/schemas/time" }, "proxy-fast": { $ref: "#/components/schemas/time" }, "proxy-control": { $ref: "#/components/schemas/time" } } }, sentAt: { $ref: "#/components/schemas/time" }, report: { type: "object", additionalProperties: !1, required: ["visibility", "loopLagMs", "handlerMaxMs", "transportBytesReceived", "channels", "pending"], properties: { visibility: { enum: ["visible", "hidden", "?"], description: "`?` without a document." }, loopLagMs: { $ref: "#/components/schemas/count" }, handlerMaxMs: { $ref: "#/components/schemas/count" }, transportBytesReceived: { type: ["number", "null"], minimum: 0, description: "null: not measured." }, channels: { type: "object", additionalProperties: !1, properties: { proxy: { type: "object", additionalProperties: !1, required: ["messages", "bytes"], properties: { messages: { type: ["number", "null"], minimum: 0 }, bytes: { type: ["number", "null"], minimum: 0 } } }, "proxy-fast": { type: "object", additionalProperties: !1, required: ["messages", "bytes"], properties: { messages: { type: ["number", "null"], minimum: 0 }, bytes: { type: ["number", "null"], minimum: 0 } } }, "proxy-control": { type: "object", additionalProperties: !1, required: ["messages", "bytes"], properties: { messages: { type: ["number", "null"], minimum: 0 }, bytes: { type: ["number", "null"], minimum: 0 } } } } }, pending: { $ref: "#/components/schemas/count" } } } } };
function validate31(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.seen === void 0 && (missing0 = "seen") || data.seenAt === void 0 && (missing0 = "seenAt") || data.sentAt === void 0 && (missing0 = "sentAt") || data.report === void 0 && (missing0 = "report"))
        return validate31.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "seen" || key0 === "seenAt" || key0 === "sentAt" || key0 === "report")) {
            return validate31.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.seen !== void 0) {
            let data0 = data.seen, _errs2 = errors;
            if (errors === _errs2)
              if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
                let _errs4 = errors;
                for (let key1 in data0)
                  if (!(key1 === "proxy" || key1 === "proxy-fast" || key1 === "proxy-control")) {
                    return validate31.errors = [{ instancePath: instancePath + "/seen", schemaPath: "#/properties/seen/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                    break;
                  }
                if (_errs4 === errors) {
                  if (data0.proxy !== void 0) {
                    let data1 = data0.proxy, _errs5 = errors;
                    if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                      return validate31.errors = [{ instancePath: instancePath + "/seen/proxy", schemaPath: "#/properties/seen/properties/proxy/type", keyword: "type", params: { type: "integer" } }], !1;
                    if (errors === _errs5 && typeof data1 == "number" && isFinite(data1) && (data1 < 1 || isNaN(data1)))
                      return validate31.errors = [{ instancePath: instancePath + "/seen/proxy", schemaPath: "#/properties/seen/properties/proxy/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                    var valid1 = _errs5 === errors;
                  } else
                    var valid1 = !0;
                  if (valid1) {
                    if (data0["proxy-fast"] !== void 0) {
                      let data2 = data0["proxy-fast"], _errs7 = errors;
                      if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2) && isFinite(data2)))
                        return validate31.errors = [{ instancePath: instancePath + "/seen/proxy-fast", schemaPath: "#/properties/seen/properties/proxy-fast/type", keyword: "type", params: { type: "integer" } }], !1;
                      if (errors === _errs7 && typeof data2 == "number" && isFinite(data2) && (data2 < 1 || isNaN(data2)))
                        return validate31.errors = [{ instancePath: instancePath + "/seen/proxy-fast", schemaPath: "#/properties/seen/properties/proxy-fast/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                      var valid1 = _errs7 === errors;
                    } else
                      var valid1 = !0;
                    if (valid1)
                      if (data0["proxy-control"] !== void 0) {
                        let data3 = data0["proxy-control"], _errs9 = errors;
                        if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3) && isFinite(data3)))
                          return validate31.errors = [{ instancePath: instancePath + "/seen/proxy-control", schemaPath: "#/properties/seen/properties/proxy-control/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs9 && typeof data3 == "number" && isFinite(data3) && (data3 < 1 || isNaN(data3)))
                          return validate31.errors = [{ instancePath: instancePath + "/seen/proxy-control", schemaPath: "#/properties/seen/properties/proxy-control/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                        var valid1 = _errs9 === errors;
                      } else
                        var valid1 = !0;
                  }
                }
              } else
                return validate31.errors = [{ instancePath: instancePath + "/seen", schemaPath: "#/properties/seen/type", keyword: "type", params: { type: "object" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.seenAt !== void 0) {
              let data4 = data.seenAt, _errs11 = errors;
              if (errors === _errs11)
                if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
                  let _errs13 = errors;
                  for (let key2 in data4)
                    if (!(key2 === "proxy" || key2 === "proxy-fast" || key2 === "proxy-control")) {
                      return validate31.errors = [{ instancePath: instancePath + "/seenAt", schemaPath: "#/properties/seenAt/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                      break;
                    }
                  if (_errs13 === errors) {
                    if (data4.proxy !== void 0) {
                      let data5 = data4.proxy, _errs14 = errors;
                      if (!(typeof data5 == "number" && isFinite(data5)))
                        return validate31.errors = [{ instancePath: instancePath + "/seenAt/proxy", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
                      var valid2 = _errs14 === errors;
                    } else
                      var valid2 = !0;
                    if (valid2) {
                      if (data4["proxy-fast"] !== void 0) {
                        let data6 = data4["proxy-fast"], _errs17 = errors;
                        if (!(typeof data6 == "number" && isFinite(data6)))
                          return validate31.errors = [{ instancePath: instancePath + "/seenAt/proxy-fast", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
                        var valid2 = _errs17 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2)
                        if (data4["proxy-control"] !== void 0) {
                          let data7 = data4["proxy-control"], _errs20 = errors;
                          if (!(typeof data7 == "number" && isFinite(data7)))
                            return validate31.errors = [{ instancePath: instancePath + "/seenAt/proxy-control", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid2 = _errs20 === errors;
                        } else
                          var valid2 = !0;
                    }
                  }
                } else
                  return validate31.errors = [{ instancePath: instancePath + "/seenAt", schemaPath: "#/properties/seenAt/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs11 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.sentAt !== void 0) {
                let data8 = data.sentAt, _errs23 = errors;
                if (!(typeof data8 == "number" && isFinite(data8)))
                  return validate31.errors = [{ instancePath: instancePath + "/sentAt", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
                var valid0 = _errs23 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.report !== void 0) {
                  let data9 = data.report, _errs26 = errors;
                  if (errors === _errs26)
                    if (data9 && typeof data9 == "object" && !Array.isArray(data9)) {
                      let missing1;
                      if (data9.visibility === void 0 && (missing1 = "visibility") || data9.loopLagMs === void 0 && (missing1 = "loopLagMs") || data9.handlerMaxMs === void 0 && (missing1 = "handlerMaxMs") || data9.transportBytesReceived === void 0 && (missing1 = "transportBytesReceived") || data9.channels === void 0 && (missing1 = "channels") || data9.pending === void 0 && (missing1 = "pending"))
                        return validate31.errors = [{ instancePath: instancePath + "/report", schemaPath: "#/properties/report/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                      {
                        let _errs28 = errors;
                        for (let key3 in data9)
                          if (!(key3 === "visibility" || key3 === "loopLagMs" || key3 === "handlerMaxMs" || key3 === "transportBytesReceived" || key3 === "channels" || key3 === "pending")) {
                            return validate31.errors = [{ instancePath: instancePath + "/report", schemaPath: "#/properties/report/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key3 } }], !1;
                            break;
                          }
                        if (_errs28 === errors) {
                          if (data9.visibility !== void 0) {
                            let data10 = data9.visibility, _errs29 = errors;
                            if (!(data10 === "visible" || data10 === "hidden" || data10 === "?"))
                              return validate31.errors = [{ instancePath: instancePath + "/report/visibility", schemaPath: "#/properties/report/properties/visibility/enum", keyword: "enum", params: { allowedValues: schema29.properties.report.properties.visibility.enum } }], !1;
                            var valid7 = _errs29 === errors;
                          } else
                            var valid7 = !0;
                          if (valid7) {
                            if (data9.loopLagMs !== void 0) {
                              let data11 = data9.loopLagMs, _errs30 = errors;
                              if (errors === errors)
                                if (typeof data11 == "number" && isFinite(data11)) {
                                  if (data11 < 0 || isNaN(data11))
                                    return validate31.errors = [{ instancePath: instancePath + "/report/loopLagMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                } else
                                  return validate31.errors = [{ instancePath: instancePath + "/report/loopLagMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid7 = _errs30 === errors;
                            } else
                              var valid7 = !0;
                            if (valid7) {
                              if (data9.handlerMaxMs !== void 0) {
                                let data12 = data9.handlerMaxMs, _errs33 = errors;
                                if (errors === errors)
                                  if (typeof data12 == "number" && isFinite(data12)) {
                                    if (data12 < 0 || isNaN(data12))
                                      return validate31.errors = [{ instancePath: instancePath + "/report/handlerMaxMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  } else
                                    return validate31.errors = [{ instancePath: instancePath + "/report/handlerMaxMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                                var valid7 = _errs33 === errors;
                              } else
                                var valid7 = !0;
                              if (valid7) {
                                if (data9.transportBytesReceived !== void 0) {
                                  let data13 = data9.transportBytesReceived, _errs36 = errors;
                                  if (!(typeof data13 == "number" && isFinite(data13)) && data13 !== null)
                                    return validate31.errors = [{ instancePath: instancePath + "/report/transportBytesReceived", schemaPath: "#/properties/report/properties/transportBytesReceived/type", keyword: "type", params: { type: schema29.properties.report.properties.transportBytesReceived.type } }], !1;
                                  if (errors === _errs36 && typeof data13 == "number" && isFinite(data13) && (data13 < 0 || isNaN(data13)))
                                    return validate31.errors = [{ instancePath: instancePath + "/report/transportBytesReceived", schemaPath: "#/properties/report/properties/transportBytesReceived/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  var valid7 = _errs36 === errors;
                                } else
                                  var valid7 = !0;
                                if (valid7) {
                                  if (data9.channels !== void 0) {
                                    let data14 = data9.channels, _errs38 = errors;
                                    if (errors === _errs38)
                                      if (data14 && typeof data14 == "object" && !Array.isArray(data14)) {
                                        let _errs40 = errors;
                                        for (let key4 in data14)
                                          if (!(key4 === "proxy" || key4 === "proxy-fast" || key4 === "proxy-control")) {
                                            return validate31.errors = [{ instancePath: instancePath + "/report/channels", schemaPath: "#/properties/report/properties/channels/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key4 } }], !1;
                                            break;
                                          }
                                        if (_errs40 === errors) {
                                          if (data14.proxy !== void 0) {
                                            let data15 = data14.proxy, _errs41 = errors;
                                            if (errors === _errs41)
                                              if (data15 && typeof data15 == "object" && !Array.isArray(data15)) {
                                                let missing2;
                                                if (data15.messages === void 0 && (missing2 = "messages") || data15.bytes === void 0 && (missing2 = "bytes"))
                                                  return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy", schemaPath: "#/properties/report/properties/channels/properties/proxy/required", keyword: "required", params: { missingProperty: missing2 } }], !1;
                                                {
                                                  let _errs43 = errors;
                                                  for (let key5 in data15)
                                                    if (!(key5 === "messages" || key5 === "bytes")) {
                                                      return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy", schemaPath: "#/properties/report/properties/channels/properties/proxy/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 } }], !1;
                                                      break;
                                                    }
                                                  if (_errs43 === errors) {
                                                    if (data15.messages !== void 0) {
                                                      let data16 = data15.messages, _errs44 = errors;
                                                      if (!(typeof data16 == "number" && isFinite(data16)) && data16 !== null)
                                                        return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy/messages", schemaPath: "#/properties/report/properties/channels/properties/proxy/properties/messages/type", keyword: "type", params: { type: schema29.properties.report.properties.channels.properties.proxy.properties.messages.type } }], !1;
                                                      if (errors === _errs44 && typeof data16 == "number" && isFinite(data16) && (data16 < 0 || isNaN(data16)))
                                                        return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy/messages", schemaPath: "#/properties/report/properties/channels/properties/proxy/properties/messages/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                      var valid11 = _errs44 === errors;
                                                    } else
                                                      var valid11 = !0;
                                                    if (valid11)
                                                      if (data15.bytes !== void 0) {
                                                        let data17 = data15.bytes, _errs46 = errors;
                                                        if (!(typeof data17 == "number" && isFinite(data17)) && data17 !== null)
                                                          return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy/bytes", schemaPath: "#/properties/report/properties/channels/properties/proxy/properties/bytes/type", keyword: "type", params: { type: schema29.properties.report.properties.channels.properties.proxy.properties.bytes.type } }], !1;
                                                        if (errors === _errs46 && typeof data17 == "number" && isFinite(data17) && (data17 < 0 || isNaN(data17)))
                                                          return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy/bytes", schemaPath: "#/properties/report/properties/channels/properties/proxy/properties/bytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                        var valid11 = _errs46 === errors;
                                                      } else
                                                        var valid11 = !0;
                                                  }
                                                }
                                              } else
                                                return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy", schemaPath: "#/properties/report/properties/channels/properties/proxy/type", keyword: "type", params: { type: "object" } }], !1;
                                            var valid10 = _errs41 === errors;
                                          } else
                                            var valid10 = !0;
                                          if (valid10) {
                                            if (data14["proxy-fast"] !== void 0) {
                                              let data18 = data14["proxy-fast"], _errs48 = errors;
                                              if (errors === _errs48)
                                                if (data18 && typeof data18 == "object" && !Array.isArray(data18)) {
                                                  let missing3;
                                                  if (data18.messages === void 0 && (missing3 = "messages") || data18.bytes === void 0 && (missing3 = "bytes"))
                                                    return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-fast", schemaPath: "#/properties/report/properties/channels/properties/proxy-fast/required", keyword: "required", params: { missingProperty: missing3 } }], !1;
                                                  {
                                                    let _errs50 = errors;
                                                    for (let key6 in data18)
                                                      if (!(key6 === "messages" || key6 === "bytes")) {
                                                        return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-fast", schemaPath: "#/properties/report/properties/channels/properties/proxy-fast/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key6 } }], !1;
                                                        break;
                                                      }
                                                    if (_errs50 === errors) {
                                                      if (data18.messages !== void 0) {
                                                        let data19 = data18.messages, _errs51 = errors;
                                                        if (!(typeof data19 == "number" && isFinite(data19)) && data19 !== null)
                                                          return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-fast/messages", schemaPath: "#/properties/report/properties/channels/properties/proxy-fast/properties/messages/type", keyword: "type", params: { type: schema29.properties.report.properties.channels.properties["proxy-fast"].properties.messages.type } }], !1;
                                                        if (errors === _errs51 && typeof data19 == "number" && isFinite(data19) && (data19 < 0 || isNaN(data19)))
                                                          return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-fast/messages", schemaPath: "#/properties/report/properties/channels/properties/proxy-fast/properties/messages/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                        var valid12 = _errs51 === errors;
                                                      } else
                                                        var valid12 = !0;
                                                      if (valid12)
                                                        if (data18.bytes !== void 0) {
                                                          let data20 = data18.bytes, _errs53 = errors;
                                                          if (!(typeof data20 == "number" && isFinite(data20)) && data20 !== null)
                                                            return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-fast/bytes", schemaPath: "#/properties/report/properties/channels/properties/proxy-fast/properties/bytes/type", keyword: "type", params: { type: schema29.properties.report.properties.channels.properties["proxy-fast"].properties.bytes.type } }], !1;
                                                          if (errors === _errs53 && typeof data20 == "number" && isFinite(data20) && (data20 < 0 || isNaN(data20)))
                                                            return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-fast/bytes", schemaPath: "#/properties/report/properties/channels/properties/proxy-fast/properties/bytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                          var valid12 = _errs53 === errors;
                                                        } else
                                                          var valid12 = !0;
                                                    }
                                                  }
                                                } else
                                                  return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-fast", schemaPath: "#/properties/report/properties/channels/properties/proxy-fast/type", keyword: "type", params: { type: "object" } }], !1;
                                              var valid10 = _errs48 === errors;
                                            } else
                                              var valid10 = !0;
                                            if (valid10)
                                              if (data14["proxy-control"] !== void 0) {
                                                let data21 = data14["proxy-control"], _errs55 = errors;
                                                if (errors === _errs55)
                                                  if (data21 && typeof data21 == "object" && !Array.isArray(data21)) {
                                                    let missing4;
                                                    if (data21.messages === void 0 && (missing4 = "messages") || data21.bytes === void 0 && (missing4 = "bytes"))
                                                      return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-control", schemaPath: "#/properties/report/properties/channels/properties/proxy-control/required", keyword: "required", params: { missingProperty: missing4 } }], !1;
                                                    {
                                                      let _errs57 = errors;
                                                      for (let key7 in data21)
                                                        if (!(key7 === "messages" || key7 === "bytes")) {
                                                          return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-control", schemaPath: "#/properties/report/properties/channels/properties/proxy-control/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key7 } }], !1;
                                                          break;
                                                        }
                                                      if (_errs57 === errors) {
                                                        if (data21.messages !== void 0) {
                                                          let data22 = data21.messages, _errs58 = errors;
                                                          if (!(typeof data22 == "number" && isFinite(data22)) && data22 !== null)
                                                            return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-control/messages", schemaPath: "#/properties/report/properties/channels/properties/proxy-control/properties/messages/type", keyword: "type", params: { type: schema29.properties.report.properties.channels.properties["proxy-control"].properties.messages.type } }], !1;
                                                          if (errors === _errs58 && typeof data22 == "number" && isFinite(data22) && (data22 < 0 || isNaN(data22)))
                                                            return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-control/messages", schemaPath: "#/properties/report/properties/channels/properties/proxy-control/properties/messages/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                          var valid13 = _errs58 === errors;
                                                        } else
                                                          var valid13 = !0;
                                                        if (valid13)
                                                          if (data21.bytes !== void 0) {
                                                            let data23 = data21.bytes, _errs60 = errors;
                                                            if (!(typeof data23 == "number" && isFinite(data23)) && data23 !== null)
                                                              return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-control/bytes", schemaPath: "#/properties/report/properties/channels/properties/proxy-control/properties/bytes/type", keyword: "type", params: { type: schema29.properties.report.properties.channels.properties["proxy-control"].properties.bytes.type } }], !1;
                                                            if (errors === _errs60 && typeof data23 == "number" && isFinite(data23) && (data23 < 0 || isNaN(data23)))
                                                              return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-control/bytes", schemaPath: "#/properties/report/properties/channels/properties/proxy-control/properties/bytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                            var valid13 = _errs60 === errors;
                                                          } else
                                                            var valid13 = !0;
                                                      }
                                                    }
                                                  } else
                                                    return validate31.errors = [{ instancePath: instancePath + "/report/channels/proxy-control", schemaPath: "#/properties/report/properties/channels/properties/proxy-control/type", keyword: "type", params: { type: "object" } }], !1;
                                                var valid10 = _errs55 === errors;
                                              } else
                                                var valid10 = !0;
                                          }
                                        }
                                      } else
                                        return validate31.errors = [{ instancePath: instancePath + "/report/channels", schemaPath: "#/properties/report/properties/channels/type", keyword: "type", params: { type: "object" } }], !1;
                                    var valid7 = _errs38 === errors;
                                  } else
                                    var valid7 = !0;
                                  if (valid7)
                                    if (data9.pending !== void 0) {
                                      let data24 = data9.pending, _errs62 = errors;
                                      if (errors === errors)
                                        if (typeof data24 == "number" && isFinite(data24)) {
                                          if (data24 < 0 || isNaN(data24))
                                            return validate31.errors = [{ instancePath: instancePath + "/report/pending", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                        } else
                                          return validate31.errors = [{ instancePath: instancePath + "/report/pending", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                                      var valid7 = _errs62 === errors;
                                    } else
                                      var valid7 = !0;
                                }
                              }
                            }
                          }
                        }
                      }
                    } else
                      return validate31.errors = [{ instancePath: instancePath + "/report", schemaPath: "#/properties/report/type", keyword: "type", params: { type: "object" } }], !1;
                  var valid0 = _errs26 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate31.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate31.errors = vErrors, errors === 0;
}
function validate29(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.link.report")
            return validate29.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.link.report" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate29.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate29.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate31(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate31.errors : vErrors.concat(validate31.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate29.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate29.errors = vErrors, errors === 0;
}
function validate28(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate29(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate29.errors : vErrors.concat(validate29.errors), errors = vErrors.length), validate28.errors = vErrors, errors === 0;
}
var check4 = validate34;
function validate35(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.link.tunnel-unseen")
            return validate35.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.link.tunnel-unseen" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate35.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate35.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                    for (let key0 in data3) {
                      return validate35.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/link.tunnel-unseen/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  else
                    return validate35.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/link.tunnel-unseen/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate35.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate35.errors = vErrors, errors === 0;
}
function validate34(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate35(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate35.errors : vErrors.concat(validate35.errors), errors = vErrors.length), validate34.errors = vErrors, errors === 0;
}
var check5 = validate38;
var schema42 = { type: "object", additionalProperties: !1, required: ["mbps", "medianMbps", "startedAt", "completedAt", "clockEpoch"], properties: { mbps: { $ref: "#/components/schemas/count" }, medianMbps: { type: ["number", "null"], minimum: 0, description: "Over the page's window of samples; null before it has enough of them." }, startedAt: { $ref: "#/components/schemas/count" }, completedAt: { $ref: "#/components/schemas/count" }, clockEpoch: { type: "number", minimum: 0, description: "Where the page's clock starts, which the two times are on." } } };
function validate41(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.mbps === void 0 && (missing0 = "mbps") || data.medianMbps === void 0 && (missing0 = "medianMbps") || data.startedAt === void 0 && (missing0 = "startedAt") || data.completedAt === void 0 && (missing0 = "completedAt") || data.clockEpoch === void 0 && (missing0 = "clockEpoch"))
        return validate41.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "mbps" || key0 === "medianMbps" || key0 === "startedAt" || key0 === "completedAt" || key0 === "clockEpoch")) {
            return validate41.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.mbps !== void 0) {
            let data0 = data.mbps, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "number" && isFinite(data0)) {
                if (data0 < 0 || isNaN(data0))
                  return validate41.errors = [{ instancePath: instancePath + "/mbps", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              } else
                return validate41.errors = [{ instancePath: instancePath + "/mbps", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.medianMbps !== void 0) {
              let data1 = data.medianMbps, _errs5 = errors;
              if (!(typeof data1 == "number" && isFinite(data1)) && data1 !== null)
                return validate41.errors = [{ instancePath: instancePath + "/medianMbps", schemaPath: "#/properties/medianMbps/type", keyword: "type", params: { type: schema42.properties.medianMbps.type } }], !1;
              if (errors === _errs5 && typeof data1 == "number" && isFinite(data1) && (data1 < 0 || isNaN(data1)))
                return validate41.errors = [{ instancePath: instancePath + "/medianMbps", schemaPath: "#/properties/medianMbps/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.startedAt !== void 0) {
                let data2 = data.startedAt, _errs7 = errors;
                if (errors === errors)
                  if (typeof data2 == "number" && isFinite(data2)) {
                    if (data2 < 0 || isNaN(data2))
                      return validate41.errors = [{ instancePath: instancePath + "/startedAt", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                  } else
                    return validate41.errors = [{ instancePath: instancePath + "/startedAt", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.completedAt !== void 0) {
                  let data3 = data.completedAt, _errs10 = errors;
                  if (errors === errors)
                    if (typeof data3 == "number" && isFinite(data3)) {
                      if (data3 < 0 || isNaN(data3))
                        return validate41.errors = [{ instancePath: instancePath + "/completedAt", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                    } else
                      return validate41.errors = [{ instancePath: instancePath + "/completedAt", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                  var valid0 = _errs10 === errors;
                } else
                  var valid0 = !0;
                if (valid0)
                  if (data.clockEpoch !== void 0) {
                    let data4 = data.clockEpoch, _errs13 = errors;
                    if (errors === _errs13)
                      if (typeof data4 == "number" && isFinite(data4)) {
                        if (data4 < 0 || isNaN(data4))
                          return validate41.errors = [{ instancePath: instancePath + "/clockEpoch", schemaPath: "#/properties/clockEpoch/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                      } else
                        return validate41.errors = [{ instancePath: instancePath + "/clockEpoch", schemaPath: "#/properties/clockEpoch/type", keyword: "type", params: { type: "number" } }], !1;
                    var valid0 = _errs13 === errors;
                  } else
                    var valid0 = !0;
              }
            }
          }
        }
      }
    } else
      return validate41.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate41.errors = vErrors, errors === 0;
}
function validate39(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.link.sample")
            return validate39.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.link.sample" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate39.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate39.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate41(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate41.errors : vErrors.concat(validate41.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate39.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate39.errors = vErrors, errors === 0;
}
function validate38(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate39(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate39.errors : vErrors.concat(validate39.errors), errors = vErrors.length), validate38.errors = vErrors, errors === 0;
}
var check6 = validate44;
var func2 = (text) => [...text].length;
function validate45(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.identity.challenge")
            return validate45.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.identity.challenge" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate45.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate45.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.nonce === void 0 && (missing0 = "nonce"))
                      return validate45.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.challenge/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (key0 !== "nonce") {
                          return validate45.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.challenge/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors && data3.nonce !== void 0) {
                        let data4 = data3.nonce;
                        if (errors === errors)
                          if (typeof data4 == "string") {
                            if (func2(data4) < 1)
                              return validate45.errors = [{ instancePath: instancePath + "/data/nonce", schemaPath: "#/components/schemas/identity.challenge/properties/nonce/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                          } else
                            return validate45.errors = [{ instancePath: instancePath + "/data/nonce", schemaPath: "#/components/schemas/identity.challenge/properties/nonce/type", keyword: "type", params: { type: "string" } }], !1;
                      }
                    }
                  } else
                    return validate45.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.challenge/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate45.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate45.errors = vErrors, errors === 0;
}
function validate44(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate45(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate45.errors : vErrors.concat(validate45.errors), errors = vErrors.length), validate44.errors = vErrors, errors === 0;
}
var check7 = validate48;
function validate49(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate49.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.identity.proof")
            return validate49.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.identity.proof" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate49.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  let missing1;
                  if (data2.publicKey === void 0 && (missing1 = "publicKey") || data2.signature === void 0 && (missing1 = "signature"))
                    return validate49.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.proof/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs7 = errors;
                    for (let key0 in data2)
                      if (!(key0 === "publicKey" || key0 === "signature")) {
                        return validate49.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.proof/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                        break;
                      }
                    if (_errs7 === errors) {
                      if (data2.publicKey !== void 0) {
                        let data3 = data2.publicKey, _errs8 = errors;
                        if (errors === _errs8)
                          if (typeof data3 == "string") {
                            if (func2(data3) < 1)
                              return validate49.errors = [{ instancePath: instancePath + "/data/publicKey", schemaPath: "#/components/schemas/identity.proof/properties/publicKey/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                          } else
                            return validate49.errors = [{ instancePath: instancePath + "/data/publicKey", schemaPath: "#/components/schemas/identity.proof/properties/publicKey/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid3 = _errs8 === errors;
                      } else
                        var valid3 = !0;
                      if (valid3)
                        if (data2.signature !== void 0) {
                          let data4 = data2.signature, _errs10 = errors;
                          if (errors === _errs10)
                            if (typeof data4 == "string") {
                              if (func2(data4) < 1)
                                return validate49.errors = [{ instancePath: instancePath + "/data/signature", schemaPath: "#/components/schemas/identity.proof/properties/signature/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                            } else
                              return validate49.errors = [{ instancePath: instancePath + "/data/signature", schemaPath: "#/components/schemas/identity.proof/properties/signature/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs10 === errors;
                        } else
                          var valid3 = !0;
                    }
                  }
                } else
                  return validate49.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.proof/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate49.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate49.errors = vErrors, errors === 0;
}
function validate48(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate49(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate49.errors : vErrors.concat(validate49.errors), errors = vErrors.length), validate48.errors = vErrors, errors === 0;
}
var check8 = validate52;
var schema54 = { type: "object", additionalProperties: !1, required: ["method", "path", "query", "headers", "bodyBytes"], properties: { method: { enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] }, path: { type: "string" }, query: { type: "string", description: "Without the question mark; may be empty." }, headers: { $ref: "#/components/schemas/headers" }, bodyBytes: { type: "integer", minimum: 0 } } };
function validate55(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.method === void 0 && (missing0 = "method") || data.path === void 0 && (missing0 = "path") || data.query === void 0 && (missing0 = "query") || data.headers === void 0 && (missing0 = "headers") || data.bodyBytes === void 0 && (missing0 = "bodyBytes"))
        return validate55.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "method" || key0 === "path" || key0 === "query" || key0 === "headers" || key0 === "bodyBytes")) {
            return validate55.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.method !== void 0) {
            let data0 = data.method, _errs2 = errors;
            if (!(data0 === "GET" || data0 === "HEAD" || data0 === "POST" || data0 === "PUT" || data0 === "PATCH" || data0 === "DELETE"))
              return validate55.errors = [{ instancePath: instancePath + "/method", schemaPath: "#/properties/method/enum", keyword: "enum", params: { allowedValues: schema54.properties.method.enum } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.path !== void 0) {
              let _errs3 = errors;
              if (typeof data.path != "string")
                return validate55.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.query !== void 0) {
                let _errs5 = errors;
                if (typeof data.query != "string")
                  return validate55.errors = [{ instancePath: instancePath + "/query", schemaPath: "#/properties/query/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs5 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.headers !== void 0) {
                  let data3 = data.headers, _errs7 = errors;
                  if (errors === errors)
                    if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                      for (let key1 in data3) {
                        let _errs11 = errors;
                        if (typeof data3[key1] != "string")
                          return validate55.errors = [{ instancePath: instancePath + "/headers/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/headers/additionalProperties/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs11 === errors;
                        if (!valid2)
                          break;
                      }
                    else
                      return validate55.errors = [{ instancePath: instancePath + "/headers", schemaPath: "#/components/schemas/headers/type", keyword: "type", params: { type: "object" } }], !1;
                  var valid0 = _errs7 === errors;
                } else
                  var valid0 = !0;
                if (valid0)
                  if (data.bodyBytes !== void 0) {
                    let data5 = data.bodyBytes, _errs13 = errors;
                    if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5) && isFinite(data5)))
                      return validate55.errors = [{ instancePath: instancePath + "/bodyBytes", schemaPath: "#/properties/bodyBytes/type", keyword: "type", params: { type: "integer" } }], !1;
                    if (errors === _errs13 && typeof data5 == "number" && isFinite(data5) && (data5 < 0 || isNaN(data5)))
                      return validate55.errors = [{ instancePath: instancePath + "/bodyBytes", schemaPath: "#/properties/bodyBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                    var valid0 = _errs13 === errors;
                  } else
                    var valid0 = !0;
              }
            }
          }
        }
      }
    } else
      return validate55.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate55.errors = vErrors, errors === 0;
}
function validate53(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.http.request")
            return validate53.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.http.request" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate53.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate53.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate55(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate55.errors : vErrors.concat(validate55.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate53.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate53.errors = vErrors, errors === 0;
}
function validate52(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate53(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate53.errors : vErrors.concat(validate53.errors), errors = vErrors.length), validate52.errors = vErrors, errors === 0;
}
var check9 = validate58;
function validate61(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.status === void 0 && (missing0 = "status") || data.headers === void 0 && (missing0 = "headers"))
        return validate61.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "status" || key0 === "headers")) {
            return validate61.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.status !== void 0) {
            let data0 = data.status, _errs2 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0)))
              return validate61.errors = [{ instancePath: instancePath + "/status", schemaPath: "#/properties/status/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs2 && typeof data0 == "number" && isFinite(data0)) {
              if (data0 > 599 || isNaN(data0))
                return validate61.errors = [{ instancePath: instancePath + "/status", schemaPath: "#/properties/status/maximum", keyword: "maximum", params: { comparison: "<=", limit: 599 } }], !1;
              if (data0 < 200 || isNaN(data0))
                return validate61.errors = [{ instancePath: instancePath + "/status", schemaPath: "#/properties/status/minimum", keyword: "minimum", params: { comparison: ">=", limit: 200 } }], !1;
            }
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.headers !== void 0) {
              let data1 = data.headers, _errs4 = errors;
              if (errors === errors)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1))
                  for (let key1 in data1) {
                    let _errs8 = errors;
                    if (typeof data1[key1] != "string")
                      return validate61.errors = [{ instancePath: instancePath + "/headers/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/headers/additionalProperties/type", keyword: "type", params: { type: "string" } }], !1;
                    var valid2 = _errs8 === errors;
                    if (!valid2)
                      break;
                  }
                else
                  return validate61.errors = [{ instancePath: instancePath + "/headers", schemaPath: "#/components/schemas/headers/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate61.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate61.errors = vErrors, errors === 0;
}
function validate59(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate59.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.http.response")
            return validate59.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.http.response" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate59.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              validate61(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate61.errors : vErrors.concat(validate61.errors), errors = vErrors.length);
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate59.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate59.errors = vErrors, errors === 0;
}
function validate58(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate59(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate59.errors : vErrors.concat(validate59.errors), errors = vErrors.length), validate58.errors = vErrors, errors === 0;
}
var check10 = validate64;
function validate65(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate65.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.http.cancel")
            return validate65.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.http.cancel" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate65.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  let _errs7 = errors;
                  for (let key0 in data2)
                    if (key0 !== "reason") {
                      return validate65.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/http.cancel/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  if (_errs7 === errors && data2.reason !== void 0 && typeof data2.reason != "string")
                    return validate65.errors = [{ instancePath: instancePath + "/data/reason", schemaPath: "#/components/schemas/http.cancel/properties/reason/type", keyword: "type", params: { type: "string" } }], !1;
                } else
                  return validate65.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/http.cancel/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate65.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate65.errors = vErrors, errors === 0;
}
function validate64(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate65(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate65.errors : vErrors.concat(validate65.errors), errors = vErrors.length), validate64.errors = vErrors, errors === 0;
}
var check11 = validate68;
var schema65 = { type: "array", description: "The message of TinyBase's synchronizer: request id, message, body.", minItems: 3, items: [{ type: ["string", "null"] }, { type: "integer" }, !0], additionalItems: !1 };
function validate69(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate69.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.viewer.sync")
            return validate69.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.viewer.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate69.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate69.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate69.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema65.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate69.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate69.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate69.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate69.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate69.errors = vErrors, errors === 0;
}
function validate68(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate69(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate69.errors : vErrors.concat(validate69.errors), errors = vErrors.length), validate68.errors = vErrors, errors === 0;
}
var check12 = validate72;
function validate73(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate73.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.viewing.sync")
            return validate73.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.viewing.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate73.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate73.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate73.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema65.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate73.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate73.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate73.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate73.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate73.errors = vErrors, errors === 0;
}
function validate72(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate73(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate73.errors : vErrors.concat(validate73.errors), errors = vErrors.length), validate72.errors = vErrors, errors === 0;
}
var check13 = validate76;
function validate77(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate77.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.material.sync")
            return validate77.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.material.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate77.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate77.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate77.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema65.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate77.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate77.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate77.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate77.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate77.errors = vErrors, errors === 0;
}
function validate76(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate77(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate77.errors : vErrors.concat(validate77.errors), errors = vErrors.length), validate76.errors = vErrors, errors === 0;
}
var check14 = validate80;
function validate81(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate81.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.server.sync")
            return validate81.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.server.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate81.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate81.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate81.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema65.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate81.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate81.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate81.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate81.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate81.errors = vErrors, errors === 0;
}
function validate80(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate81(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate81.errors : vErrors.concat(validate81.errors), errors = vErrors.length), validate80.errors = vErrors, errors === 0;
}
var check15 = validate84;
function validate85(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate85.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.proxy.sync")
            return validate85.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.proxy.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate85.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate85.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate85.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema65.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate85.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate85.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate85.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate85.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate85.errors = vErrors, errors === 0;
}
function validate84(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate85(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate85.errors : vErrors.concat(validate85.errors), errors = vErrors.length), validate84.errors = vErrors, errors === 0;
}
var check16 = validate88;
function validate89(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate89.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.connecting.sync")
            return validate89.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.connecting.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate89.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate89.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate89.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema65.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate89.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate89.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate89.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate89.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate89.errors = vErrors, errors === 0;
}
function validate88(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate89(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors), errors = vErrors.length), validate88.errors = vErrors, errors === 0;
}
var check17 = validate92;
function validate93(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate93.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.signalling.sync")
            return validate93.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.signalling.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate93.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate93.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate93.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema65.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate93.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate93.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate93.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate93.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate93.errors = vErrors, errors === 0;
}
function validate92(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate93(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate93.errors : vErrors.concat(validate93.errors), errors = vErrors.length), validate92.errors = vErrors, errors === 0;
}
var check18 = validate96;
function validate97(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex"))
        return validate97.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex")) {
            return validate97.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let data0 = data.sourceKey, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (func2(data0) > 256)
                  return validate97.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                if (func2(data0) < 1)
                  return validate97.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
              } else
                return validate97.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs5 = errors, _errs6 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate97.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs6 && typeof data1 == "number" && isFinite(data1) && (data1 < 0 || isNaN(data1)))
                return validate97.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate97.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate97.errors = vErrors, errors === 0;
}
function validate96(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate97(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate97.errors : vErrors.concat(validate97.errors), errors = vErrors.length), validate96.errors = vErrors, errors === 0;
}
var check19 = validate99;
function validate100(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.positionSeconds === void 0 && (missing0 = "positionSeconds"))
        return validate100.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "positionSeconds")) {
            return validate100.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate100.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate100.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.positionSeconds !== void 0) {
              let data1 = data.positionSeconds, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate100.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate100.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate100.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate100.errors = vErrors, errors === 0;
}
function validate99(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate100(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate100.errors : vErrors.concat(validate100.errors), errors = vErrors.length), validate99.errors = vErrors, errors === 0;
}
var check20 = validate102;
function validate102(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return typeof data != "boolean" ? (validate102.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewer.sync.values/properties/paused/type", keyword: "type", params: { type: "boolean" } }], !1) : (validate102.errors = vErrors, errors === 0);
}
var check21 = validate103;
var schema95 = { type: "object", additionalProperties: !1, required: ["mode"], properties: { mode: { enum: ["auto", "manual"] }, height: { type: "integer", minimum: 1, description: "The step on the screen." }, visible: { type: "object", description: "The picture on the screen, in physical pixels.", additionalProperties: !1, required: ["width", "height"], properties: { width: { type: "integer", minimum: 1 }, height: { type: "integer", minimum: 1 } } } } };
function validate103(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.mode === void 0 && (missing0 = "mode"))
        return validate103.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "mode" || key0 === "height" || key0 === "visible")) {
            return validate103.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.mode !== void 0) {
            let data0 = data.mode, _errs3 = errors;
            if (!(data0 === "auto" || data0 === "manual"))
              return validate103.errors = [{ instancePath: instancePath + "/mode", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/mode/enum", keyword: "enum", params: { allowedValues: schema95.properties.mode.enum } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.height !== void 0) {
              let data1 = data.height, _errs4 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate103.errors = [{ instancePath: instancePath + "/height", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/height/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs4 && typeof data1 == "number" && isFinite(data1) && (data1 < 1 || isNaN(data1)))
                return validate103.errors = [{ instancePath: instancePath + "/height", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/height/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.visible !== void 0) {
                let data2 = data.visible, _errs6 = errors;
                if (errors === _errs6)
                  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                    let missing1;
                    if (data2.width === void 0 && (missing1 = "width") || data2.height === void 0 && (missing1 = "height"))
                      return validate103.errors = [{ instancePath: instancePath + "/visible", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/visible/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                    {
                      let _errs8 = errors;
                      for (let key1 in data2)
                        if (!(key1 === "width" || key1 === "height")) {
                          return validate103.errors = [{ instancePath: instancePath + "/visible", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/visible/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                          break;
                        }
                      if (_errs8 === errors) {
                        if (data2.width !== void 0) {
                          let data3 = data2.width, _errs9 = errors;
                          if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3) && isFinite(data3)))
                            return validate103.errors = [{ instancePath: instancePath + "/visible/width", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/visible/properties/width/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs9 && typeof data3 == "number" && isFinite(data3) && (data3 < 1 || isNaN(data3)))
                            return validate103.errors = [{ instancePath: instancePath + "/visible/width", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/visible/properties/width/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2)
                          if (data2.height !== void 0) {
                            let data4 = data2.height, _errs11 = errors;
                            if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                              return validate103.errors = [{ instancePath: instancePath + "/visible/height", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/visible/properties/height/type", keyword: "type", params: { type: "integer" } }], !1;
                            if (errors === _errs11 && typeof data4 == "number" && isFinite(data4) && (data4 < 1 || isNaN(data4)))
                              return validate103.errors = [{ instancePath: instancePath + "/visible/height", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/visible/properties/height/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                      }
                    }
                  } else
                    return validate103.errors = [{ instancePath: instancePath + "/visible", schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/properties/visible/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs6 === errors;
              } else
                var valid1 = !0;
          }
        }
      }
    } else
      return validate103.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewer.sync.values/properties/picture/type", keyword: "type", params: { type: "object" } }], !1;
  return validate103.errors = vErrors, errors === 0;
}
var check22 = validate104;
var schema97 = { oneOf: [{ type: "object", additionalProperties: !1, required: ["off"], properties: { off: { const: !0 } } }, { type: "object", additionalProperties: !1, required: ["fileIndex", "trackIndex"], properties: { fileIndex: { $ref: "#/components/schemas/index" }, trackIndex: { type: ["integer", "null"], minimum: 0, description: "Null for a file beside the video." } } }] };
function validate105(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors, valid0 = !1, passing0 = null, _errs1 = errors;
  if (errors === _errs1)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.off === void 0 && (missing0 = "off")) {
        let err0 = { instancePath, schemaPath: "#/oneOf/0/required", keyword: "required", params: { missingProperty: missing0 } };
        vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
      } else {
        let _errs3 = errors;
        for (let key0 in data)
          if (key0 !== "off") {
            let err1 = { instancePath, schemaPath: "#/oneOf/0/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } };
            vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
            break;
          }
        if (_errs3 === errors && data.off !== void 0 && data.off !== !0) {
          let err2 = { instancePath: instancePath + "/off", schemaPath: "#/oneOf/0/properties/off/const", keyword: "const", params: { allowedValue: !0 } };
          vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++;
        }
      }
    } else {
      let err3 = { instancePath, schemaPath: "#/oneOf/0/type", keyword: "type", params: { type: "object" } };
      vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
    }
  var _valid0 = _errs1 === errors;
  _valid0 && (valid0 = !0, passing0 = 0);
  let _errs5 = errors;
  if (errors === _errs5)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing1;
      if (data.fileIndex === void 0 && (missing1 = "fileIndex") || data.trackIndex === void 0 && (missing1 = "trackIndex")) {
        let err4 = { instancePath, schemaPath: "#/oneOf/1/required", keyword: "required", params: { missingProperty: missing1 } };
        vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++;
      } else {
        let _errs7 = errors;
        for (let key1 in data)
          if (!(key1 === "fileIndex" || key1 === "trackIndex")) {
            let err5 = { instancePath, schemaPath: "#/oneOf/1/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } };
            vErrors === null ? vErrors = [err5] : vErrors.push(err5), errors++;
            break;
          }
        if (_errs7 === errors) {
          if (data.fileIndex !== void 0) {
            let data1 = data.fileIndex, _errs8 = errors, _errs9 = errors;
            if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1))) {
              let err6 = { instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } };
              vErrors === null ? vErrors = [err6] : vErrors.push(err6), errors++;
            }
            if (errors === _errs9 && typeof data1 == "number" && isFinite(data1) && (data1 < 0 || isNaN(data1))) {
              let err7 = { instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
              vErrors === null ? vErrors = [err7] : vErrors.push(err7), errors++;
            }
            var valid2 = _errs8 === errors;
          } else
            var valid2 = !0;
          if (valid2)
            if (data.trackIndex !== void 0) {
              let data2 = data.trackIndex, _errs11 = errors;
              if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2) && isFinite(data2)) && data2 !== null) {
                let err8 = { instancePath: instancePath + "/trackIndex", schemaPath: "#/oneOf/1/properties/trackIndex/type", keyword: "type", params: { type: schema97.oneOf[1].properties.trackIndex.type } };
                vErrors === null ? vErrors = [err8] : vErrors.push(err8), errors++;
              }
              if (errors === _errs11 && typeof data2 == "number" && isFinite(data2) && (data2 < 0 || isNaN(data2))) {
                let err9 = { instancePath: instancePath + "/trackIndex", schemaPath: "#/oneOf/1/properties/trackIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                vErrors === null ? vErrors = [err9] : vErrors.push(err9), errors++;
              }
              var valid2 = _errs11 === errors;
            } else
              var valid2 = !0;
        }
      }
    } else {
      let err10 = { instancePath, schemaPath: "#/oneOf/1/type", keyword: "type", params: { type: "object" } };
      vErrors === null ? vErrors = [err10] : vErrors.push(err10), errors++;
    }
  var _valid0 = _errs5 === errors;
  if (_valid0 && valid0 ? (valid0 = !1, passing0 = [passing0, 1]) : _valid0 && (valid0 = !0, passing0 = 1), valid0)
    errors = _errs0, vErrors !== null && (_errs0 ? vErrors.length = _errs0 : vErrors = null);
  else {
    let err11 = { instancePath, schemaPath: "#/oneOf", keyword: "oneOf", params: { passingSchemas: passing0 } };
    return vErrors === null ? vErrors = [err11] : vErrors.push(err11), errors++, validate105.errors = vErrors, !1;
  }
  return validate105.errors = vErrors, errors === 0;
}
function validate104(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate105(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate105.errors : vErrors.concat(validate105.errors), errors = vErrors.length), validate104.errors = vErrors, errors === 0;
}
var check23 = validate107;
function validate108(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.trackIndex === void 0 && (missing0 = "trackIndex") || data.browserPlays === void 0 && (missing0 = "browserPlays"))
        return validate108.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "trackIndex" || key0 === "browserPlays")) {
            return validate108.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.trackIndex !== void 0) {
            let data0 = data.trackIndex, _errs2 = errors, _errs3 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0)))
              return validate108.errors = [{ instancePath: instancePath + "/trackIndex", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs3 && typeof data0 == "number" && isFinite(data0) && (data0 < 0 || isNaN(data0)))
              return validate108.errors = [{ instancePath: instancePath + "/trackIndex", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.browserPlays !== void 0) {
              let _errs5 = errors;
              if (typeof data.browserPlays != "boolean")
                return validate108.errors = [{ instancePath: instancePath + "/browserPlays", schemaPath: "#/properties/browserPlays/type", keyword: "type", params: { type: "boolean" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate108.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate108.errors = vErrors, errors === 0;
}
function validate107(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate108(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate108.errors : vErrors.concat(validate108.errors), errors = vErrors.length), validate107.errors = vErrors, errors === 0;
}
var check24 = validate110;
var schema103 = { type: "object", description: "What the page says of its playback. The times are on the page's clock.", additionalProperties: !1, required: ["seekId", "positionSeconds", "playing", "waiting"], properties: { seekId: { $ref: "#/components/schemas/uuid" }, positionSeconds: { $ref: "#/components/schemas/position" }, playing: { type: "boolean" }, waiting: { type: "boolean", description: "Whether the picture stands for want of material." }, sessionId: { type: "string", minLength: 1, maxLength: 256, description: "The output that plays; absent for a file played without one. The bound is chosen." }, onScreen: { type: "boolean" }, inPictureInPicture: { type: "boolean" }, bufferedAheadSec: { $ref: "#/components/schemas/count" }, bufferLimitSeconds: { $ref: "#/components/schemas/count" }, bufferedRanges: { type: "object", additionalProperties: !1, properties: { video: { $ref: "#/components/schemas/ranges" }, audio: { $ref: "#/components/schemas/ranges" }, media: { $ref: "#/components/schemas/ranges" }, timestampOffsets: { type: "object", description: "Seconds the browser adds to the times of a track.", additionalProperties: !1, properties: { video: { type: "number" }, audio: { type: "number" } } } } }, captureClockEpoch: { type: "number", description: "Where the page's clock starts." }, captureStartedAtBrowser: { $ref: "#/components/schemas/time" }, captureCompletedAtBrowser: { $ref: "#/components/schemas/time" }, appendEpoch: { type: "string", minLength: 1, maxLength: 256, description: "Names the counters of the two services; another one starts them again. The bound is chosen." }, appendSnapshotAt: { $ref: "#/components/schemas/time" }, appendService: { $ref: "#/components/schemas/appendService" }, fragmentService: { $ref: "#/components/schemas/fragmentService" }, requestDemand: { $ref: "#/components/schemas/requestDemand" } } }, func7 = Object.prototype.hasOwnProperty;
function validate112(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (Array.isArray(data)) {
      if (data.length > 256)
        return validate112.errors = [{ instancePath, schemaPath: "#/maxItems", keyword: "maxItems", params: { limit: 256 } }], !1;
      {
        var valid0 = !0;
        let len0 = data.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data0 = data[i0], _errs1 = errors;
          if (errors === _errs1)
            if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
              let missing0;
              if (data0.start === void 0 && (missing0 = "start") || data0.end === void 0 && (missing0 = "end"))
                return validate112.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/items/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
              {
                let _errs3 = errors;
                for (let key0 in data0)
                  if (!(key0 === "start" || key0 === "end")) {
                    return validate112.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                    break;
                  }
                if (_errs3 === errors) {
                  if (data0.start !== void 0) {
                    let data1 = data0.start, _errs4 = errors;
                    if (errors === errors)
                      if (typeof data1 == "number" && isFinite(data1)) {
                        if (data1 < 0 || isNaN(data1))
                          return validate112.errors = [{ instancePath: instancePath + "/" + i0 + "/start", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                      } else
                        return validate112.errors = [{ instancePath: instancePath + "/" + i0 + "/start", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
                    var valid1 = _errs4 === errors;
                  } else
                    var valid1 = !0;
                  if (valid1)
                    if (data0.end !== void 0) {
                      let data2 = data0.end, _errs7 = errors;
                      if (errors === errors)
                        if (typeof data2 == "number" && isFinite(data2)) {
                          if (data2 < 0 || isNaN(data2))
                            return validate112.errors = [{ instancePath: instancePath + "/" + i0 + "/end", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        } else
                          return validate112.errors = [{ instancePath: instancePath + "/" + i0 + "/end", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
                      var valid1 = _errs7 === errors;
                    } else
                      var valid1 = !0;
                }
              }
            } else
              return validate112.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/items/type", keyword: "type", params: { type: "object" } }], !1;
          var valid0 = _errs1 === errors;
          if (!valid0)
            break;
        }
      }
    } else
      return validate112.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "array" } }], !1;
  return validate112.errors = vErrors, errors === 0;
}
var schema116 = { type: "object", additionalProperties: !1, required: ["bytes", "elapsedMs", "operations", "samples"], properties: { bytes: { $ref: "#/components/schemas/index" }, elapsedMs: { $ref: "#/components/schemas/count" }, operations: { $ref: "#/components/schemas/index" }, samples: { type: "array", description: "The bound is chosen.", maxItems: 128, items: { type: "object", additionalProperties: !1, required: ["bytes", "elapsedMs", "ageMs", "fragmentId", "fragmentStartSeconds"], properties: { bytes: { $ref: "#/components/schemas/index" }, elapsedMs: { $ref: "#/components/schemas/count" }, ageMs: { $ref: "#/components/schemas/count" }, fragmentId: { $ref: "#/components/schemas/fragmentId" }, fragmentSequence: { type: ["integer", "null"], minimum: 0 }, partIndex: { type: ["integer", "null"], minimum: 0 }, fragmentStartSeconds: { type: ["number", "null"] }, executeMs: { type: ["number", "null"], minimum: 0 } } } } } }, schema123 = { type: ["string", "null"], maxLength: 128, description: "The bound is chosen." };
function validate118(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.bytes === void 0 && (missing0 = "bytes") || data.elapsedMs === void 0 && (missing0 = "elapsedMs") || data.operations === void 0 && (missing0 = "operations") || data.samples === void 0 && (missing0 = "samples"))
        return validate118.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "bytes" || key0 === "elapsedMs" || key0 === "operations" || key0 === "samples")) {
            return validate118.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.bytes !== void 0) {
            let data0 = data.bytes, _errs2 = errors, _errs3 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0)))
              return validate118.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs3 && typeof data0 == "number" && isFinite(data0) && (data0 < 0 || isNaN(data0)))
              return validate118.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.elapsedMs !== void 0) {
              let data1 = data.elapsedMs, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate118.errors = [{ instancePath: instancePath + "/elapsedMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate118.errors = [{ instancePath: instancePath + "/elapsedMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.operations !== void 0) {
                let data2 = data.operations, _errs8 = errors, _errs9 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2) && isFinite(data2)))
                  return validate118.errors = [{ instancePath: instancePath + "/operations", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                if (errors === _errs9 && typeof data2 == "number" && isFinite(data2) && (data2 < 0 || isNaN(data2)))
                  return validate118.errors = [{ instancePath: instancePath + "/operations", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.samples !== void 0) {
                  let data3 = data.samples, _errs11 = errors;
                  if (errors === _errs11)
                    if (Array.isArray(data3)) {
                      if (data3.length > 128)
                        return validate118.errors = [{ instancePath: instancePath + "/samples", schemaPath: "#/properties/samples/maxItems", keyword: "maxItems", params: { limit: 128 } }], !1;
                      {
                        var valid4 = !0;
                        let len0 = data3.length;
                        for (let i0 = 0; i0 < len0; i0++) {
                          let data4 = data3[i0], _errs13 = errors;
                          if (errors === _errs13)
                            if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
                              let missing1;
                              if (data4.bytes === void 0 && (missing1 = "bytes") || data4.elapsedMs === void 0 && (missing1 = "elapsedMs") || data4.ageMs === void 0 && (missing1 = "ageMs") || data4.fragmentId === void 0 && (missing1 = "fragmentId") || data4.fragmentStartSeconds === void 0 && (missing1 = "fragmentStartSeconds"))
                                return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0, schemaPath: "#/properties/samples/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                              {
                                let _errs15 = errors;
                                for (let key1 in data4)
                                  if (!(key1 === "bytes" || key1 === "elapsedMs" || key1 === "ageMs" || key1 === "fragmentId" || key1 === "fragmentSequence" || key1 === "partIndex" || key1 === "fragmentStartSeconds" || key1 === "executeMs")) {
                                    return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0, schemaPath: "#/properties/samples/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                    break;
                                  }
                                if (_errs15 === errors) {
                                  if (data4.bytes !== void 0) {
                                    let data5 = data4.bytes, _errs16 = errors, _errs17 = errors;
                                    if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5) && isFinite(data5)))
                                      return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bytes", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                                    if (errors === _errs17 && typeof data5 == "number" && isFinite(data5) && (data5 < 0 || isNaN(data5)))
                                      return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bytes", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                    var valid5 = _errs16 === errors;
                                  } else
                                    var valid5 = !0;
                                  if (valid5) {
                                    if (data4.elapsedMs !== void 0) {
                                      let data6 = data4.elapsedMs, _errs19 = errors;
                                      if (errors === errors)
                                        if (typeof data6 == "number" && isFinite(data6)) {
                                          if (data6 < 0 || isNaN(data6))
                                            return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/elapsedMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                        } else
                                          return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/elapsedMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                                      var valid5 = _errs19 === errors;
                                    } else
                                      var valid5 = !0;
                                    if (valid5) {
                                      if (data4.ageMs !== void 0) {
                                        let data7 = data4.ageMs, _errs22 = errors;
                                        if (errors === errors)
                                          if (typeof data7 == "number" && isFinite(data7)) {
                                            if (data7 < 0 || isNaN(data7))
                                              return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/ageMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                          } else
                                            return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/ageMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                                        var valid5 = _errs22 === errors;
                                      } else
                                        var valid5 = !0;
                                      if (valid5) {
                                        if (data4.fragmentId !== void 0) {
                                          let data8 = data4.fragmentId, _errs25 = errors, _errs26 = errors;
                                          if (typeof data8 != "string" && data8 !== null)
                                            return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentId", schemaPath: "#/components/schemas/fragmentId/type", keyword: "type", params: { type: schema123.type } }], !1;
                                          if (errors === _errs26 && typeof data8 == "string" && func2(data8) > 128)
                                            return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentId", schemaPath: "#/components/schemas/fragmentId/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                                          var valid5 = _errs25 === errors;
                                        } else
                                          var valid5 = !0;
                                        if (valid5) {
                                          if (data4.fragmentSequence !== void 0) {
                                            let data9 = data4.fragmentSequence, _errs28 = errors;
                                            if (!(typeof data9 == "number" && !(data9 % 1) && !isNaN(data9) && isFinite(data9)) && data9 !== null)
                                              return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentSequence", schemaPath: "#/properties/samples/items/properties/fragmentSequence/type", keyword: "type", params: { type: schema116.properties.samples.items.properties.fragmentSequence.type } }], !1;
                                            if (errors === _errs28 && typeof data9 == "number" && isFinite(data9) && (data9 < 0 || isNaN(data9)))
                                              return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentSequence", schemaPath: "#/properties/samples/items/properties/fragmentSequence/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                            var valid5 = _errs28 === errors;
                                          } else
                                            var valid5 = !0;
                                          if (valid5) {
                                            if (data4.partIndex !== void 0) {
                                              let data10 = data4.partIndex, _errs30 = errors;
                                              if (!(typeof data10 == "number" && !(data10 % 1) && !isNaN(data10) && isFinite(data10)) && data10 !== null)
                                                return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/partIndex", schemaPath: "#/properties/samples/items/properties/partIndex/type", keyword: "type", params: { type: schema116.properties.samples.items.properties.partIndex.type } }], !1;
                                              if (errors === _errs30 && typeof data10 == "number" && isFinite(data10) && (data10 < 0 || isNaN(data10)))
                                                return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/partIndex", schemaPath: "#/properties/samples/items/properties/partIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                              var valid5 = _errs30 === errors;
                                            } else
                                              var valid5 = !0;
                                            if (valid5) {
                                              if (data4.fragmentStartSeconds !== void 0) {
                                                let data11 = data4.fragmentStartSeconds, _errs32 = errors;
                                                if (!(typeof data11 == "number" && isFinite(data11)) && data11 !== null)
                                                  return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentStartSeconds", schemaPath: "#/properties/samples/items/properties/fragmentStartSeconds/type", keyword: "type", params: { type: schema116.properties.samples.items.properties.fragmentStartSeconds.type } }], !1;
                                                var valid5 = _errs32 === errors;
                                              } else
                                                var valid5 = !0;
                                              if (valid5)
                                                if (data4.executeMs !== void 0) {
                                                  let data12 = data4.executeMs, _errs34 = errors;
                                                  if (!(typeof data12 == "number" && isFinite(data12)) && data12 !== null)
                                                    return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/executeMs", schemaPath: "#/properties/samples/items/properties/executeMs/type", keyword: "type", params: { type: schema116.properties.samples.items.properties.executeMs.type } }], !1;
                                                  if (errors === _errs34 && typeof data12 == "number" && isFinite(data12) && (data12 < 0 || isNaN(data12)))
                                                    return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/executeMs", schemaPath: "#/properties/samples/items/properties/executeMs/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                  var valid5 = _errs34 === errors;
                                                } else
                                                  var valid5 = !0;
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              }
                            } else
                              return validate118.errors = [{ instancePath: instancePath + "/samples/" + i0, schemaPath: "#/properties/samples/items/type", keyword: "type", params: { type: "object" } }], !1;
                          var valid4 = _errs13 === errors;
                          if (!valid4)
                            break;
                        }
                      }
                    } else
                      return validate118.errors = [{ instancePath: instancePath + "/samples", schemaPath: "#/properties/samples/type", keyword: "type", params: { type: "array" } }], !1;
                  var valid0 = _errs11 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate118.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate118.errors = vErrors, errors === 0;
}
function validate117(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.init === void 0 && (missing0 = "init") || data.media === void 0 && (missing0 = "media"))
        return validate117.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "init" || key0 === "media")) {
            return validate117.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.init !== void 0) {
            let _errs2 = errors;
            validate118(data.init, { instancePath: instancePath + "/init", parentData: data, parentDataProperty: "init", rootData }) || (vErrors = vErrors === null ? validate118.errors : vErrors.concat(validate118.errors), errors = vErrors.length);
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.media !== void 0) {
              let _errs3 = errors;
              validate118(data.media, { instancePath: instancePath + "/media", parentData: data, parentDataProperty: "media", rootData }) || (vErrors = vErrors === null ? validate118.errors : vErrors.concat(validate118.errors), errors = vErrors.length);
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate117.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate117.errors = vErrors, errors === 0;
}
function validate116(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.video === void 0 && (missing0 = "video") || data.audio === void 0 && (missing0 = "audio"))
        return validate116.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "video" || key0 === "audio")) {
            return validate116.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.video !== void 0) {
            let _errs2 = errors;
            validate117(data.video, { instancePath: instancePath + "/video", parentData: data, parentDataProperty: "video", rootData }) || (vErrors = vErrors === null ? validate117.errors : vErrors.concat(validate117.errors), errors = vErrors.length);
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.audio !== void 0) {
              let _errs3 = errors;
              validate117(data.audio, { instancePath: instancePath + "/audio", parentData: data, parentDataProperty: "audio", rootData }) || (vErrors = vErrors === null ? validate117.errors : vErrors.concat(validate117.errors), errors = vErrors.length);
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate116.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate116.errors = vErrors, errors === 0;
}
var schema126 = { type: "object", additionalProperties: !1, required: ["bytes", "elapsedMs", "operations", "samples"], properties: { bytes: { $ref: "#/components/schemas/index" }, elapsedMs: { $ref: "#/components/schemas/count" }, operations: { $ref: "#/components/schemas/index" }, samples: { type: "array", description: "The bound is chosen.", maxItems: 128, items: { type: "object", additionalProperties: !1, required: ["bytes", "elapsedMs", "ageMs", "fragmentId", "fragmentStartSeconds"], properties: { bytes: { $ref: "#/components/schemas/index" }, elapsedMs: { $ref: "#/components/schemas/count" }, ageMs: { $ref: "#/components/schemas/count" }, fragmentId: { $ref: "#/components/schemas/fragmentId" }, fragmentSequence: { type: ["integer", "null"], minimum: 0 }, partIndex: { type: ["integer", "null"], minimum: 0 }, fragmentStartSeconds: { type: ["number", "null"] }, parseElapsedMs: { type: ["number", "null"], minimum: 0 }, bufferingElapsedMs: { type: ["number", "null"], minimum: 0 }, bufferingAgeMs: { type: ["number", "null"], minimum: 0 }, eventAgesMs: { type: "object", additionalProperties: !1, properties: { loadStart: { type: ["number", "null"], minimum: 0 }, loadFirstByte: { type: ["number", "null"], minimum: 0 }, loadEnd: { type: ["number", "null"], minimum: 0 }, parseStart: { type: ["number", "null"], minimum: 0 }, parseEnd: { type: ["number", "null"], minimum: 0 }, bufferingStart: { type: ["number", "null"], minimum: 0 }, bufferingEnd: { type: ["number", "null"], minimum: 0 } } } } } } } };
function validate126(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.bytes === void 0 && (missing0 = "bytes") || data.elapsedMs === void 0 && (missing0 = "elapsedMs") || data.operations === void 0 && (missing0 = "operations") || data.samples === void 0 && (missing0 = "samples"))
        return validate126.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "bytes" || key0 === "elapsedMs" || key0 === "operations" || key0 === "samples")) {
            return validate126.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.bytes !== void 0) {
            let data0 = data.bytes, _errs2 = errors, _errs3 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0)))
              return validate126.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs3 && typeof data0 == "number" && isFinite(data0) && (data0 < 0 || isNaN(data0)))
              return validate126.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.elapsedMs !== void 0) {
              let data1 = data.elapsedMs, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate126.errors = [{ instancePath: instancePath + "/elapsedMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate126.errors = [{ instancePath: instancePath + "/elapsedMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.operations !== void 0) {
                let data2 = data.operations, _errs8 = errors, _errs9 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2) && isFinite(data2)))
                  return validate126.errors = [{ instancePath: instancePath + "/operations", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                if (errors === _errs9 && typeof data2 == "number" && isFinite(data2) && (data2 < 0 || isNaN(data2)))
                  return validate126.errors = [{ instancePath: instancePath + "/operations", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.samples !== void 0) {
                  let data3 = data.samples, _errs11 = errors;
                  if (errors === _errs11)
                    if (Array.isArray(data3)) {
                      if (data3.length > 128)
                        return validate126.errors = [{ instancePath: instancePath + "/samples", schemaPath: "#/properties/samples/maxItems", keyword: "maxItems", params: { limit: 128 } }], !1;
                      {
                        var valid4 = !0;
                        let len0 = data3.length;
                        for (let i0 = 0; i0 < len0; i0++) {
                          let data4 = data3[i0], _errs13 = errors;
                          if (errors === _errs13)
                            if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
                              let missing1;
                              if (data4.bytes === void 0 && (missing1 = "bytes") || data4.elapsedMs === void 0 && (missing1 = "elapsedMs") || data4.ageMs === void 0 && (missing1 = "ageMs") || data4.fragmentId === void 0 && (missing1 = "fragmentId") || data4.fragmentStartSeconds === void 0 && (missing1 = "fragmentStartSeconds"))
                                return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0, schemaPath: "#/properties/samples/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                              {
                                let _errs15 = errors;
                                for (let key1 in data4)
                                  if (!func7.call(schema126.properties.samples.items.properties, key1)) {
                                    return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0, schemaPath: "#/properties/samples/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                    break;
                                  }
                                if (_errs15 === errors) {
                                  if (data4.bytes !== void 0) {
                                    let data5 = data4.bytes, _errs16 = errors, _errs17 = errors;
                                    if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5) && isFinite(data5)))
                                      return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bytes", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                                    if (errors === _errs17 && typeof data5 == "number" && isFinite(data5) && (data5 < 0 || isNaN(data5)))
                                      return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bytes", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                    var valid5 = _errs16 === errors;
                                  } else
                                    var valid5 = !0;
                                  if (valid5) {
                                    if (data4.elapsedMs !== void 0) {
                                      let data6 = data4.elapsedMs, _errs19 = errors;
                                      if (errors === errors)
                                        if (typeof data6 == "number" && isFinite(data6)) {
                                          if (data6 < 0 || isNaN(data6))
                                            return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/elapsedMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                        } else
                                          return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/elapsedMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                                      var valid5 = _errs19 === errors;
                                    } else
                                      var valid5 = !0;
                                    if (valid5) {
                                      if (data4.ageMs !== void 0) {
                                        let data7 = data4.ageMs, _errs22 = errors;
                                        if (errors === errors)
                                          if (typeof data7 == "number" && isFinite(data7)) {
                                            if (data7 < 0 || isNaN(data7))
                                              return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/ageMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                          } else
                                            return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/ageMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                                        var valid5 = _errs22 === errors;
                                      } else
                                        var valid5 = !0;
                                      if (valid5) {
                                        if (data4.fragmentId !== void 0) {
                                          let data8 = data4.fragmentId, _errs25 = errors, _errs26 = errors;
                                          if (typeof data8 != "string" && data8 !== null)
                                            return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentId", schemaPath: "#/components/schemas/fragmentId/type", keyword: "type", params: { type: schema123.type } }], !1;
                                          if (errors === _errs26 && typeof data8 == "string" && func2(data8) > 128)
                                            return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentId", schemaPath: "#/components/schemas/fragmentId/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                                          var valid5 = _errs25 === errors;
                                        } else
                                          var valid5 = !0;
                                        if (valid5) {
                                          if (data4.fragmentSequence !== void 0) {
                                            let data9 = data4.fragmentSequence, _errs28 = errors;
                                            if (!(typeof data9 == "number" && !(data9 % 1) && !isNaN(data9) && isFinite(data9)) && data9 !== null)
                                              return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentSequence", schemaPath: "#/properties/samples/items/properties/fragmentSequence/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.fragmentSequence.type } }], !1;
                                            if (errors === _errs28 && typeof data9 == "number" && isFinite(data9) && (data9 < 0 || isNaN(data9)))
                                              return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentSequence", schemaPath: "#/properties/samples/items/properties/fragmentSequence/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                            var valid5 = _errs28 === errors;
                                          } else
                                            var valid5 = !0;
                                          if (valid5) {
                                            if (data4.partIndex !== void 0) {
                                              let data10 = data4.partIndex, _errs30 = errors;
                                              if (!(typeof data10 == "number" && !(data10 % 1) && !isNaN(data10) && isFinite(data10)) && data10 !== null)
                                                return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/partIndex", schemaPath: "#/properties/samples/items/properties/partIndex/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.partIndex.type } }], !1;
                                              if (errors === _errs30 && typeof data10 == "number" && isFinite(data10) && (data10 < 0 || isNaN(data10)))
                                                return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/partIndex", schemaPath: "#/properties/samples/items/properties/partIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                              var valid5 = _errs30 === errors;
                                            } else
                                              var valid5 = !0;
                                            if (valid5) {
                                              if (data4.fragmentStartSeconds !== void 0) {
                                                let data11 = data4.fragmentStartSeconds, _errs32 = errors;
                                                if (!(typeof data11 == "number" && isFinite(data11)) && data11 !== null)
                                                  return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/fragmentStartSeconds", schemaPath: "#/properties/samples/items/properties/fragmentStartSeconds/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.fragmentStartSeconds.type } }], !1;
                                                var valid5 = _errs32 === errors;
                                              } else
                                                var valid5 = !0;
                                              if (valid5) {
                                                if (data4.parseElapsedMs !== void 0) {
                                                  let data12 = data4.parseElapsedMs, _errs34 = errors;
                                                  if (!(typeof data12 == "number" && isFinite(data12)) && data12 !== null)
                                                    return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/parseElapsedMs", schemaPath: "#/properties/samples/items/properties/parseElapsedMs/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.parseElapsedMs.type } }], !1;
                                                  if (errors === _errs34 && typeof data12 == "number" && isFinite(data12) && (data12 < 0 || isNaN(data12)))
                                                    return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/parseElapsedMs", schemaPath: "#/properties/samples/items/properties/parseElapsedMs/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                  var valid5 = _errs34 === errors;
                                                } else
                                                  var valid5 = !0;
                                                if (valid5) {
                                                  if (data4.bufferingElapsedMs !== void 0) {
                                                    let data13 = data4.bufferingElapsedMs, _errs36 = errors;
                                                    if (!(typeof data13 == "number" && isFinite(data13)) && data13 !== null)
                                                      return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bufferingElapsedMs", schemaPath: "#/properties/samples/items/properties/bufferingElapsedMs/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.bufferingElapsedMs.type } }], !1;
                                                    if (errors === _errs36 && typeof data13 == "number" && isFinite(data13) && (data13 < 0 || isNaN(data13)))
                                                      return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bufferingElapsedMs", schemaPath: "#/properties/samples/items/properties/bufferingElapsedMs/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                    var valid5 = _errs36 === errors;
                                                  } else
                                                    var valid5 = !0;
                                                  if (valid5) {
                                                    if (data4.bufferingAgeMs !== void 0) {
                                                      let data14 = data4.bufferingAgeMs, _errs38 = errors;
                                                      if (!(typeof data14 == "number" && isFinite(data14)) && data14 !== null)
                                                        return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bufferingAgeMs", schemaPath: "#/properties/samples/items/properties/bufferingAgeMs/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.bufferingAgeMs.type } }], !1;
                                                      if (errors === _errs38 && typeof data14 == "number" && isFinite(data14) && (data14 < 0 || isNaN(data14)))
                                                        return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/bufferingAgeMs", schemaPath: "#/properties/samples/items/properties/bufferingAgeMs/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                      var valid5 = _errs38 === errors;
                                                    } else
                                                      var valid5 = !0;
                                                    if (valid5)
                                                      if (data4.eventAgesMs !== void 0) {
                                                        let data15 = data4.eventAgesMs, _errs40 = errors;
                                                        if (errors === _errs40)
                                                          if (data15 && typeof data15 == "object" && !Array.isArray(data15)) {
                                                            let _errs42 = errors;
                                                            for (let key2 in data15)
                                                              if (!(key2 === "loadStart" || key2 === "loadFirstByte" || key2 === "loadEnd" || key2 === "parseStart" || key2 === "parseEnd" || key2 === "bufferingStart" || key2 === "bufferingEnd")) {
                                                                return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs", schemaPath: "#/properties/samples/items/properties/eventAgesMs/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                                                                break;
                                                              }
                                                            if (_errs42 === errors) {
                                                              if (data15.loadStart !== void 0) {
                                                                let data16 = data15.loadStart, _errs43 = errors;
                                                                if (!(typeof data16 == "number" && isFinite(data16)) && data16 !== null)
                                                                  return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/loadStart", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/loadStart/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.eventAgesMs.properties.loadStart.type } }], !1;
                                                                if (errors === _errs43 && typeof data16 == "number" && isFinite(data16) && (data16 < 0 || isNaN(data16)))
                                                                  return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/loadStart", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/loadStart/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                var valid10 = _errs43 === errors;
                                                              } else
                                                                var valid10 = !0;
                                                              if (valid10) {
                                                                if (data15.loadFirstByte !== void 0) {
                                                                  let data17 = data15.loadFirstByte, _errs45 = errors;
                                                                  if (!(typeof data17 == "number" && isFinite(data17)) && data17 !== null)
                                                                    return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/loadFirstByte", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/loadFirstByte/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.eventAgesMs.properties.loadFirstByte.type } }], !1;
                                                                  if (errors === _errs45 && typeof data17 == "number" && isFinite(data17) && (data17 < 0 || isNaN(data17)))
                                                                    return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/loadFirstByte", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/loadFirstByte/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                  var valid10 = _errs45 === errors;
                                                                } else
                                                                  var valid10 = !0;
                                                                if (valid10) {
                                                                  if (data15.loadEnd !== void 0) {
                                                                    let data18 = data15.loadEnd, _errs47 = errors;
                                                                    if (!(typeof data18 == "number" && isFinite(data18)) && data18 !== null)
                                                                      return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/loadEnd", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/loadEnd/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.eventAgesMs.properties.loadEnd.type } }], !1;
                                                                    if (errors === _errs47 && typeof data18 == "number" && isFinite(data18) && (data18 < 0 || isNaN(data18)))
                                                                      return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/loadEnd", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/loadEnd/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                    var valid10 = _errs47 === errors;
                                                                  } else
                                                                    var valid10 = !0;
                                                                  if (valid10) {
                                                                    if (data15.parseStart !== void 0) {
                                                                      let data19 = data15.parseStart, _errs49 = errors;
                                                                      if (!(typeof data19 == "number" && isFinite(data19)) && data19 !== null)
                                                                        return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/parseStart", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/parseStart/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.eventAgesMs.properties.parseStart.type } }], !1;
                                                                      if (errors === _errs49 && typeof data19 == "number" && isFinite(data19) && (data19 < 0 || isNaN(data19)))
                                                                        return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/parseStart", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/parseStart/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                      var valid10 = _errs49 === errors;
                                                                    } else
                                                                      var valid10 = !0;
                                                                    if (valid10) {
                                                                      if (data15.parseEnd !== void 0) {
                                                                        let data20 = data15.parseEnd, _errs51 = errors;
                                                                        if (!(typeof data20 == "number" && isFinite(data20)) && data20 !== null)
                                                                          return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/parseEnd", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/parseEnd/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.eventAgesMs.properties.parseEnd.type } }], !1;
                                                                        if (errors === _errs51 && typeof data20 == "number" && isFinite(data20) && (data20 < 0 || isNaN(data20)))
                                                                          return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/parseEnd", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/parseEnd/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                        var valid10 = _errs51 === errors;
                                                                      } else
                                                                        var valid10 = !0;
                                                                      if (valid10) {
                                                                        if (data15.bufferingStart !== void 0) {
                                                                          let data21 = data15.bufferingStart, _errs53 = errors;
                                                                          if (!(typeof data21 == "number" && isFinite(data21)) && data21 !== null)
                                                                            return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/bufferingStart", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/bufferingStart/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.eventAgesMs.properties.bufferingStart.type } }], !1;
                                                                          if (errors === _errs53 && typeof data21 == "number" && isFinite(data21) && (data21 < 0 || isNaN(data21)))
                                                                            return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/bufferingStart", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/bufferingStart/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                          var valid10 = _errs53 === errors;
                                                                        } else
                                                                          var valid10 = !0;
                                                                        if (valid10)
                                                                          if (data15.bufferingEnd !== void 0) {
                                                                            let data22 = data15.bufferingEnd, _errs55 = errors;
                                                                            if (!(typeof data22 == "number" && isFinite(data22)) && data22 !== null)
                                                                              return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/bufferingEnd", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/bufferingEnd/type", keyword: "type", params: { type: schema126.properties.samples.items.properties.eventAgesMs.properties.bufferingEnd.type } }], !1;
                                                                            if (errors === _errs55 && typeof data22 == "number" && isFinite(data22) && (data22 < 0 || isNaN(data22)))
                                                                              return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs/bufferingEnd", schemaPath: "#/properties/samples/items/properties/eventAgesMs/properties/bufferingEnd/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                            var valid10 = _errs55 === errors;
                                                                          } else
                                                                            var valid10 = !0;
                                                                      }
                                                                    }
                                                                  }
                                                                }
                                                              }
                                                            }
                                                          } else
                                                            return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0 + "/eventAgesMs", schemaPath: "#/properties/samples/items/properties/eventAgesMs/type", keyword: "type", params: { type: "object" } }], !1;
                                                        var valid5 = _errs40 === errors;
                                                      } else
                                                        var valid5 = !0;
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              }
                            } else
                              return validate126.errors = [{ instancePath: instancePath + "/samples/" + i0, schemaPath: "#/properties/samples/items/type", keyword: "type", params: { type: "object" } }], !1;
                          var valid4 = _errs13 === errors;
                          if (!valid4)
                            break;
                        }
                      }
                    } else
                      return validate126.errors = [{ instancePath: instancePath + "/samples", schemaPath: "#/properties/samples/type", keyword: "type", params: { type: "array" } }], !1;
                  var valid0 = _errs11 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate126.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate126.errors = vErrors, errors === 0;
}
function validate125(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.init === void 0 && (missing0 = "init") || data.media === void 0 && (missing0 = "media"))
        return validate125.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "init" || key0 === "media")) {
            return validate125.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.init !== void 0) {
            let _errs2 = errors;
            validate126(data.init, { instancePath: instancePath + "/init", parentData: data, parentDataProperty: "init", rootData }) || (vErrors = vErrors === null ? validate126.errors : vErrors.concat(validate126.errors), errors = vErrors.length);
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.media !== void 0) {
              let _errs3 = errors;
              validate126(data.media, { instancePath: instancePath + "/media", parentData: data, parentDataProperty: "media", rootData }) || (vErrors = vErrors === null ? validate126.errors : vErrors.concat(validate126.errors), errors = vErrors.length);
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate125.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate125.errors = vErrors, errors === 0;
}
function validate124(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.video === void 0 && (missing0 = "video") || data.audio === void 0 && (missing0 = "audio"))
        return validate124.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "video" || key0 === "audio")) {
            return validate124.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.video !== void 0) {
            let _errs2 = errors;
            validate125(data.video, { instancePath: instancePath + "/video", parentData: data, parentDataProperty: "video", rootData }) || (vErrors = vErrors === null ? validate125.errors : vErrors.concat(validate125.errors), errors = vErrors.length);
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.audio !== void 0) {
              let _errs3 = errors;
              validate125(data.audio, { instancePath: instancePath + "/audio", parentData: data, parentDataProperty: "audio", rootData }) || (vErrors = vErrors === null ? validate125.errors : vErrors.concat(validate125.errors), errors = vErrors.length);
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate124.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate124.errors = vErrors, errors === 0;
}
var schema134 = { description: "The page's requests and streams. The order of the two forms matters: the validator takes the first error of the first form, so with `available: true` first a list above its bound is refused for its size and not for its form.", oneOf: [{ type: "object", additionalProperties: !1, required: ["available", "snapshotAt", "forwardLimitSeconds", "streams", "open", "closed", "cut"], properties: { available: { const: !0 }, snapshotAt: { $ref: "#/components/schemas/time" }, forwardLimitSeconds: { type: ["number", "null"], exclusiveMinimum: 0 }, streams: { type: "object", additionalProperties: !1, required: ["video", "audio"], properties: { video: { $ref: "#/components/schemas/requestDemand.stream" }, audio: { $ref: "#/components/schemas/requestDemand.stream" } } }, open: { type: "array", maxItems: 64, description: "The bound is chosen.", items: { $ref: "#/components/schemas/requestDemand.open" } }, closed: { type: "array", maxItems: 64, description: "The bound is chosen.", items: { $ref: "#/components/schemas/requestDemand.closed" } }, cut: { type: "object", description: "How many entries each list has left out.", additionalProperties: !1, required: ["open", "closed"], properties: { open: { $ref: "#/components/schemas/index" }, closed: { $ref: "#/components/schemas/index" } } } } }, { type: "object", additionalProperties: !1, required: ["available", "reason"], properties: { available: { const: !1 }, reason: { enum: ["http-transport", "no-player"] } } }] }, schema136 = { type: ["object", "null"], additionalProperties: !1, required: ["state", "sn", "releasedAgeMs"], properties: { state: { type: "string", maxLength: 256, description: "The player's name of the state; one the proxy does not know is read as `OTHER`. The bound is chosen." }, sn: { type: ["integer", "null"], minimum: 0 }, releasedAgeMs: { type: ["number", "null"], minimum: 0 }, stoppedFor: { const: "seek-restatement" } } }, schema138 = { type: "object", description: "A request without an answer yet.", additionalProperties: !1, required: ["id", "path", "method", "link", "attempt", "releasedAgeMs", "receivedBytes"], properties: { id: { type: "string", maxLength: 240, description: "The method, the path and `#` with the attempt. The bound is chosen." }, path: { type: "string", maxLength: 200, pattern: "^/[!-~]*$", description: "The bound is chosen." }, method: { type: "string", pattern: "^[A-Z]{1,16}$" }, link: { enum: ["media", "control", null] }, attempt: { type: "integer", minimum: 1 }, releasedAgeMs: { $ref: "#/components/schemas/count" }, receivedBytes: { $ref: "#/components/schemas/index" } } }, pattern6 = new RegExp("^/[!-~]*$", "u"), pattern7 = new RegExp("^[A-Z]{1,16}$", "u");
function validate133(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.path === void 0 && (missing0 = "path") || data.method === void 0 && (missing0 = "method") || data.link === void 0 && (missing0 = "link") || data.attempt === void 0 && (missing0 = "attempt") || data.releasedAgeMs === void 0 && (missing0 = "releasedAgeMs") || data.receivedBytes === void 0 && (missing0 = "receivedBytes"))
        return validate133.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "path" || key0 === "method" || key0 === "link" || key0 === "attempt" || key0 === "releasedAgeMs" || key0 === "receivedBytes")) {
            return validate133.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === _errs2)
              if (typeof data0 == "string") {
                if (func2(data0) > 240)
                  return validate133.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/properties/id/maxLength", keyword: "maxLength", params: { limit: 240 } }], !1;
              } else
                return validate133.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/properties/id/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.path !== void 0) {
              let data1 = data.path, _errs4 = errors;
              if (errors === _errs4)
                if (typeof data1 == "string") {
                  if (func2(data1) > 200)
                    return validate133.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/maxLength", keyword: "maxLength", params: { limit: 200 } }], !1;
                  if (!pattern6.test(data1))
                    return validate133.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/pattern", keyword: "pattern", params: { pattern: "^/[!-~]*$" } }], !1;
                } else
                  return validate133.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.method !== void 0) {
                let data2 = data.method, _errs6 = errors;
                if (errors === _errs6)
                  if (typeof data2 == "string") {
                    if (!pattern7.test(data2))
                      return validate133.errors = [{ instancePath: instancePath + "/method", schemaPath: "#/properties/method/pattern", keyword: "pattern", params: { pattern: "^[A-Z]{1,16}$" } }], !1;
                  } else
                    return validate133.errors = [{ instancePath: instancePath + "/method", schemaPath: "#/properties/method/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs6 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.link !== void 0) {
                  let data3 = data.link, _errs8 = errors;
                  if (!(data3 === "media" || data3 === "control" || data3 === null))
                    return validate133.errors = [{ instancePath: instancePath + "/link", schemaPath: "#/properties/link/enum", keyword: "enum", params: { allowedValues: schema138.properties.link.enum } }], !1;
                  var valid0 = _errs8 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.attempt !== void 0) {
                    let data4 = data.attempt, _errs9 = errors;
                    if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                      return validate133.errors = [{ instancePath: instancePath + "/attempt", schemaPath: "#/properties/attempt/type", keyword: "type", params: { type: "integer" } }], !1;
                    if (errors === _errs9 && typeof data4 == "number" && isFinite(data4) && (data4 < 1 || isNaN(data4)))
                      return validate133.errors = [{ instancePath: instancePath + "/attempt", schemaPath: "#/properties/attempt/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                    var valid0 = _errs9 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.releasedAgeMs !== void 0) {
                      let data5 = data.releasedAgeMs, _errs11 = errors;
                      if (errors === errors)
                        if (typeof data5 == "number" && isFinite(data5)) {
                          if (data5 < 0 || isNaN(data5))
                            return validate133.errors = [{ instancePath: instancePath + "/releasedAgeMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        } else
                          return validate133.errors = [{ instancePath: instancePath + "/releasedAgeMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                      var valid0 = _errs11 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0)
                      if (data.receivedBytes !== void 0) {
                        let data6 = data.receivedBytes, _errs14 = errors, _errs15 = errors;
                        if (!(typeof data6 == "number" && !(data6 % 1) && !isNaN(data6) && isFinite(data6)))
                          return validate133.errors = [{ instancePath: instancePath + "/receivedBytes", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs15 && typeof data6 == "number" && isFinite(data6) && (data6 < 0 || isNaN(data6)))
                          return validate133.errors = [{ instancePath: instancePath + "/receivedBytes", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        var valid0 = _errs14 === errors;
                      } else
                        var valid0 = !0;
                  }
                }
              }
            }
          }
        }
      }
    } else
      return validate133.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate133.errors = vErrors, errors === 0;
}
var schema141 = { type: "object", description: "A request that has ended.", additionalProperties: !1, required: ["id", "path", "method", "link", "attempt", "releasedAgeMs", "receivedBytes", "closedAgeMs", "outcome"], properties: { id: { type: "string", maxLength: 240, description: "The method, the path and `#` with the attempt. The bound is chosen." }, path: { type: "string", maxLength: 200, pattern: "^/[!-~]*$", description: "The bound is chosen." }, method: { type: "string", pattern: "^[A-Z]{1,16}$" }, link: { enum: ["media", "control", null] }, attempt: { type: "integer", minimum: 1 }, releasedAgeMs: { $ref: "#/components/schemas/count" }, receivedBytes: { $ref: "#/components/schemas/index" }, closedAgeMs: { $ref: "#/components/schemas/count" }, outcome: { enum: ["completed", "cancelled", "failed", "replaced"] } } };
function validate135(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.path === void 0 && (missing0 = "path") || data.method === void 0 && (missing0 = "method") || data.link === void 0 && (missing0 = "link") || data.attempt === void 0 && (missing0 = "attempt") || data.releasedAgeMs === void 0 && (missing0 = "releasedAgeMs") || data.receivedBytes === void 0 && (missing0 = "receivedBytes") || data.closedAgeMs === void 0 && (missing0 = "closedAgeMs") || data.outcome === void 0 && (missing0 = "outcome"))
        return validate135.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!func7.call(schema141.properties, key0)) {
            return validate135.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === _errs2)
              if (typeof data0 == "string") {
                if (func2(data0) > 240)
                  return validate135.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/properties/id/maxLength", keyword: "maxLength", params: { limit: 240 } }], !1;
              } else
                return validate135.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/properties/id/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.path !== void 0) {
              let data1 = data.path, _errs4 = errors;
              if (errors === _errs4)
                if (typeof data1 == "string") {
                  if (func2(data1) > 200)
                    return validate135.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/maxLength", keyword: "maxLength", params: { limit: 200 } }], !1;
                  if (!pattern6.test(data1))
                    return validate135.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/pattern", keyword: "pattern", params: { pattern: "^/[!-~]*$" } }], !1;
                } else
                  return validate135.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.method !== void 0) {
                let data2 = data.method, _errs6 = errors;
                if (errors === _errs6)
                  if (typeof data2 == "string") {
                    if (!pattern7.test(data2))
                      return validate135.errors = [{ instancePath: instancePath + "/method", schemaPath: "#/properties/method/pattern", keyword: "pattern", params: { pattern: "^[A-Z]{1,16}$" } }], !1;
                  } else
                    return validate135.errors = [{ instancePath: instancePath + "/method", schemaPath: "#/properties/method/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs6 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.link !== void 0) {
                  let data3 = data.link, _errs8 = errors;
                  if (!(data3 === "media" || data3 === "control" || data3 === null))
                    return validate135.errors = [{ instancePath: instancePath + "/link", schemaPath: "#/properties/link/enum", keyword: "enum", params: { allowedValues: schema141.properties.link.enum } }], !1;
                  var valid0 = _errs8 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.attempt !== void 0) {
                    let data4 = data.attempt, _errs9 = errors;
                    if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                      return validate135.errors = [{ instancePath: instancePath + "/attempt", schemaPath: "#/properties/attempt/type", keyword: "type", params: { type: "integer" } }], !1;
                    if (errors === _errs9 && typeof data4 == "number" && isFinite(data4) && (data4 < 1 || isNaN(data4)))
                      return validate135.errors = [{ instancePath: instancePath + "/attempt", schemaPath: "#/properties/attempt/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                    var valid0 = _errs9 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.releasedAgeMs !== void 0) {
                      let data5 = data.releasedAgeMs, _errs11 = errors;
                      if (errors === errors)
                        if (typeof data5 == "number" && isFinite(data5)) {
                          if (data5 < 0 || isNaN(data5))
                            return validate135.errors = [{ instancePath: instancePath + "/releasedAgeMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        } else
                          return validate135.errors = [{ instancePath: instancePath + "/releasedAgeMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                      var valid0 = _errs11 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.receivedBytes !== void 0) {
                        let data6 = data.receivedBytes, _errs14 = errors, _errs15 = errors;
                        if (!(typeof data6 == "number" && !(data6 % 1) && !isNaN(data6) && isFinite(data6)))
                          return validate135.errors = [{ instancePath: instancePath + "/receivedBytes", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs15 && typeof data6 == "number" && isFinite(data6) && (data6 < 0 || isNaN(data6)))
                          return validate135.errors = [{ instancePath: instancePath + "/receivedBytes", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        var valid0 = _errs14 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0) {
                        if (data.closedAgeMs !== void 0) {
                          let data7 = data.closedAgeMs, _errs17 = errors;
                          if (errors === errors)
                            if (typeof data7 == "number" && isFinite(data7)) {
                              if (data7 < 0 || isNaN(data7))
                                return validate135.errors = [{ instancePath: instancePath + "/closedAgeMs", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                            } else
                              return validate135.errors = [{ instancePath: instancePath + "/closedAgeMs", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid0 = _errs17 === errors;
                        } else
                          var valid0 = !0;
                        if (valid0)
                          if (data.outcome !== void 0) {
                            let data8 = data.outcome, _errs20 = errors;
                            if (!(data8 === "completed" || data8 === "cancelled" || data8 === "failed" || data8 === "replaced"))
                              return validate135.errors = [{ instancePath: instancePath + "/outcome", schemaPath: "#/properties/outcome/enum", keyword: "enum", params: { allowedValues: schema141.properties.outcome.enum } }], !1;
                            var valid0 = _errs20 === errors;
                          } else
                            var valid0 = !0;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    } else
      return validate135.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate135.errors = vErrors, errors === 0;
}
function validate132(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors, valid0 = !1, passing0 = null, _errs1 = errors;
  if (errors === _errs1)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.available === void 0 && (missing0 = "available") || data.snapshotAt === void 0 && (missing0 = "snapshotAt") || data.forwardLimitSeconds === void 0 && (missing0 = "forwardLimitSeconds") || data.streams === void 0 && (missing0 = "streams") || data.open === void 0 && (missing0 = "open") || data.closed === void 0 && (missing0 = "closed") || data.cut === void 0 && (missing0 = "cut")) {
        let err0 = { instancePath, schemaPath: "#/oneOf/0/required", keyword: "required", params: { missingProperty: missing0 } };
        vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
      } else {
        let _errs3 = errors;
        for (let key0 in data)
          if (!(key0 === "available" || key0 === "snapshotAt" || key0 === "forwardLimitSeconds" || key0 === "streams" || key0 === "open" || key0 === "closed" || key0 === "cut")) {
            let err1 = { instancePath, schemaPath: "#/oneOf/0/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } };
            vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
            break;
          }
        if (_errs3 === errors) {
          if (data.available !== void 0) {
            let _errs4 = errors;
            if (data.available !== !0) {
              let err2 = { instancePath: instancePath + "/available", schemaPath: "#/oneOf/0/properties/available/const", keyword: "const", params: { allowedValue: !0 } };
              vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++;
            }
            var valid1 = _errs4 === errors;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.snapshotAt !== void 0) {
              let data1 = data.snapshotAt, _errs5 = errors;
              if (!(typeof data1 == "number" && isFinite(data1))) {
                let err3 = { instancePath: instancePath + "/snapshotAt", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } };
                vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
              }
              var valid1 = _errs5 === errors;
            } else
              var valid1 = !0;
            if (valid1) {
              if (data.forwardLimitSeconds !== void 0) {
                let data2 = data.forwardLimitSeconds, _errs8 = errors;
                if (!(typeof data2 == "number" && isFinite(data2)) && data2 !== null) {
                  let err4 = { instancePath: instancePath + "/forwardLimitSeconds", schemaPath: "#/oneOf/0/properties/forwardLimitSeconds/type", keyword: "type", params: { type: schema134.oneOf[0].properties.forwardLimitSeconds.type } };
                  vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++;
                }
                if (errors === _errs8 && typeof data2 == "number" && isFinite(data2) && (data2 <= 0 || isNaN(data2))) {
                  let err5 = { instancePath: instancePath + "/forwardLimitSeconds", schemaPath: "#/oneOf/0/properties/forwardLimitSeconds/exclusiveMinimum", keyword: "exclusiveMinimum", params: { comparison: ">", limit: 0 } };
                  vErrors === null ? vErrors = [err5] : vErrors.push(err5), errors++;
                }
                var valid1 = _errs8 === errors;
              } else
                var valid1 = !0;
              if (valid1) {
                if (data.streams !== void 0) {
                  let data3 = data.streams, _errs10 = errors;
                  if (errors === _errs10)
                    if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                      let missing1;
                      if (data3.video === void 0 && (missing1 = "video") || data3.audio === void 0 && (missing1 = "audio")) {
                        let err6 = { instancePath: instancePath + "/streams", schemaPath: "#/oneOf/0/properties/streams/required", keyword: "required", params: { missingProperty: missing1 } };
                        vErrors === null ? vErrors = [err6] : vErrors.push(err6), errors++;
                      } else {
                        let _errs12 = errors;
                        for (let key1 in data3)
                          if (!(key1 === "video" || key1 === "audio")) {
                            let err7 = { instancePath: instancePath + "/streams", schemaPath: "#/oneOf/0/properties/streams/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } };
                            vErrors === null ? vErrors = [err7] : vErrors.push(err7), errors++;
                            break;
                          }
                        if (_errs12 === errors) {
                          if (data3.video !== void 0) {
                            let data4 = data3.video, _errs13 = errors, _errs14 = errors;
                            if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)) && data4 !== null) {
                              let err8 = { instancePath: instancePath + "/streams/video", schemaPath: "#/components/schemas/requestDemand.stream/type", keyword: "type", params: { type: schema136.type } };
                              vErrors === null ? vErrors = [err8] : vErrors.push(err8), errors++;
                            }
                            if (errors === _errs14 && data4 && typeof data4 == "object" && !Array.isArray(data4)) {
                              let missing2;
                              if (data4.state === void 0 && (missing2 = "state") || data4.sn === void 0 && (missing2 = "sn") || data4.releasedAgeMs === void 0 && (missing2 = "releasedAgeMs")) {
                                let err9 = { instancePath: instancePath + "/streams/video", schemaPath: "#/components/schemas/requestDemand.stream/required", keyword: "required", params: { missingProperty: missing2 } };
                                vErrors === null ? vErrors = [err9] : vErrors.push(err9), errors++;
                              } else {
                                let _errs16 = errors;
                                for (let key2 in data4)
                                  if (!(key2 === "state" || key2 === "sn" || key2 === "releasedAgeMs" || key2 === "stoppedFor")) {
                                    let err10 = { instancePath: instancePath + "/streams/video", schemaPath: "#/components/schemas/requestDemand.stream/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } };
                                    vErrors === null ? vErrors = [err10] : vErrors.push(err10), errors++;
                                    break;
                                  }
                                if (_errs16 === errors) {
                                  if (data4.state !== void 0) {
                                    let data5 = data4.state, _errs17 = errors;
                                    if (errors === _errs17)
                                      if (typeof data5 == "string") {
                                        if (func2(data5) > 256) {
                                          let err11 = { instancePath: instancePath + "/streams/video/state", schemaPath: "#/components/schemas/requestDemand.stream/properties/state/maxLength", keyword: "maxLength", params: { limit: 256 } };
                                          vErrors === null ? vErrors = [err11] : vErrors.push(err11), errors++;
                                        }
                                      } else {
                                        let err12 = { instancePath: instancePath + "/streams/video/state", schemaPath: "#/components/schemas/requestDemand.stream/properties/state/type", keyword: "type", params: { type: "string" } };
                                        vErrors === null ? vErrors = [err12] : vErrors.push(err12), errors++;
                                      }
                                    var valid5 = _errs17 === errors;
                                  } else
                                    var valid5 = !0;
                                  if (valid5) {
                                    if (data4.sn !== void 0) {
                                      let data6 = data4.sn, _errs19 = errors;
                                      if (!(typeof data6 == "number" && !(data6 % 1) && !isNaN(data6) && isFinite(data6)) && data6 !== null) {
                                        let err13 = { instancePath: instancePath + "/streams/video/sn", schemaPath: "#/components/schemas/requestDemand.stream/properties/sn/type", keyword: "type", params: { type: schema136.properties.sn.type } };
                                        vErrors === null ? vErrors = [err13] : vErrors.push(err13), errors++;
                                      }
                                      if (errors === _errs19 && typeof data6 == "number" && isFinite(data6) && (data6 < 0 || isNaN(data6))) {
                                        let err14 = { instancePath: instancePath + "/streams/video/sn", schemaPath: "#/components/schemas/requestDemand.stream/properties/sn/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                        vErrors === null ? vErrors = [err14] : vErrors.push(err14), errors++;
                                      }
                                      var valid5 = _errs19 === errors;
                                    } else
                                      var valid5 = !0;
                                    if (valid5) {
                                      if (data4.releasedAgeMs !== void 0) {
                                        let data7 = data4.releasedAgeMs, _errs21 = errors;
                                        if (!(typeof data7 == "number" && isFinite(data7)) && data7 !== null) {
                                          let err15 = { instancePath: instancePath + "/streams/video/releasedAgeMs", schemaPath: "#/components/schemas/requestDemand.stream/properties/releasedAgeMs/type", keyword: "type", params: { type: schema136.properties.releasedAgeMs.type } };
                                          vErrors === null ? vErrors = [err15] : vErrors.push(err15), errors++;
                                        }
                                        if (errors === _errs21 && typeof data7 == "number" && isFinite(data7) && (data7 < 0 || isNaN(data7))) {
                                          let err16 = { instancePath: instancePath + "/streams/video/releasedAgeMs", schemaPath: "#/components/schemas/requestDemand.stream/properties/releasedAgeMs/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                          vErrors === null ? vErrors = [err16] : vErrors.push(err16), errors++;
                                        }
                                        var valid5 = _errs21 === errors;
                                      } else
                                        var valid5 = !0;
                                      if (valid5)
                                        if (data4.stoppedFor !== void 0) {
                                          let _errs23 = errors;
                                          if (data4.stoppedFor !== "seek-restatement") {
                                            let err17 = { instancePath: instancePath + "/streams/video/stoppedFor", schemaPath: "#/components/schemas/requestDemand.stream/properties/stoppedFor/const", keyword: "const", params: { allowedValue: "seek-restatement" } };
                                            vErrors === null ? vErrors = [err17] : vErrors.push(err17), errors++;
                                          }
                                          var valid5 = _errs23 === errors;
                                        } else
                                          var valid5 = !0;
                                    }
                                  }
                                }
                              }
                            }
                            var valid3 = _errs13 === errors;
                          } else
                            var valid3 = !0;
                          if (valid3)
                            if (data3.audio !== void 0) {
                              let data9 = data3.audio, _errs24 = errors, _errs25 = errors;
                              if (!(data9 && typeof data9 == "object" && !Array.isArray(data9)) && data9 !== null) {
                                let err18 = { instancePath: instancePath + "/streams/audio", schemaPath: "#/components/schemas/requestDemand.stream/type", keyword: "type", params: { type: schema136.type } };
                                vErrors === null ? vErrors = [err18] : vErrors.push(err18), errors++;
                              }
                              if (errors === _errs25 && data9 && typeof data9 == "object" && !Array.isArray(data9)) {
                                let missing3;
                                if (data9.state === void 0 && (missing3 = "state") || data9.sn === void 0 && (missing3 = "sn") || data9.releasedAgeMs === void 0 && (missing3 = "releasedAgeMs")) {
                                  let err19 = { instancePath: instancePath + "/streams/audio", schemaPath: "#/components/schemas/requestDemand.stream/required", keyword: "required", params: { missingProperty: missing3 } };
                                  vErrors === null ? vErrors = [err19] : vErrors.push(err19), errors++;
                                } else {
                                  let _errs27 = errors;
                                  for (let key3 in data9)
                                    if (!(key3 === "state" || key3 === "sn" || key3 === "releasedAgeMs" || key3 === "stoppedFor")) {
                                      let err20 = { instancePath: instancePath + "/streams/audio", schemaPath: "#/components/schemas/requestDemand.stream/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key3 } };
                                      vErrors === null ? vErrors = [err20] : vErrors.push(err20), errors++;
                                      break;
                                    }
                                  if (_errs27 === errors) {
                                    if (data9.state !== void 0) {
                                      let data10 = data9.state, _errs28 = errors;
                                      if (errors === _errs28)
                                        if (typeof data10 == "string") {
                                          if (func2(data10) > 256) {
                                            let err21 = { instancePath: instancePath + "/streams/audio/state", schemaPath: "#/components/schemas/requestDemand.stream/properties/state/maxLength", keyword: "maxLength", params: { limit: 256 } };
                                            vErrors === null ? vErrors = [err21] : vErrors.push(err21), errors++;
                                          }
                                        } else {
                                          let err22 = { instancePath: instancePath + "/streams/audio/state", schemaPath: "#/components/schemas/requestDemand.stream/properties/state/type", keyword: "type", params: { type: "string" } };
                                          vErrors === null ? vErrors = [err22] : vErrors.push(err22), errors++;
                                        }
                                      var valid7 = _errs28 === errors;
                                    } else
                                      var valid7 = !0;
                                    if (valid7) {
                                      if (data9.sn !== void 0) {
                                        let data11 = data9.sn, _errs30 = errors;
                                        if (!(typeof data11 == "number" && !(data11 % 1) && !isNaN(data11) && isFinite(data11)) && data11 !== null) {
                                          let err23 = { instancePath: instancePath + "/streams/audio/sn", schemaPath: "#/components/schemas/requestDemand.stream/properties/sn/type", keyword: "type", params: { type: schema136.properties.sn.type } };
                                          vErrors === null ? vErrors = [err23] : vErrors.push(err23), errors++;
                                        }
                                        if (errors === _errs30 && typeof data11 == "number" && isFinite(data11) && (data11 < 0 || isNaN(data11))) {
                                          let err24 = { instancePath: instancePath + "/streams/audio/sn", schemaPath: "#/components/schemas/requestDemand.stream/properties/sn/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                          vErrors === null ? vErrors = [err24] : vErrors.push(err24), errors++;
                                        }
                                        var valid7 = _errs30 === errors;
                                      } else
                                        var valid7 = !0;
                                      if (valid7) {
                                        if (data9.releasedAgeMs !== void 0) {
                                          let data12 = data9.releasedAgeMs, _errs32 = errors;
                                          if (!(typeof data12 == "number" && isFinite(data12)) && data12 !== null) {
                                            let err25 = { instancePath: instancePath + "/streams/audio/releasedAgeMs", schemaPath: "#/components/schemas/requestDemand.stream/properties/releasedAgeMs/type", keyword: "type", params: { type: schema136.properties.releasedAgeMs.type } };
                                            vErrors === null ? vErrors = [err25] : vErrors.push(err25), errors++;
                                          }
                                          if (errors === _errs32 && typeof data12 == "number" && isFinite(data12) && (data12 < 0 || isNaN(data12))) {
                                            let err26 = { instancePath: instancePath + "/streams/audio/releasedAgeMs", schemaPath: "#/components/schemas/requestDemand.stream/properties/releasedAgeMs/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                            vErrors === null ? vErrors = [err26] : vErrors.push(err26), errors++;
                                          }
                                          var valid7 = _errs32 === errors;
                                        } else
                                          var valid7 = !0;
                                        if (valid7)
                                          if (data9.stoppedFor !== void 0) {
                                            let _errs34 = errors;
                                            if (data9.stoppedFor !== "seek-restatement") {
                                              let err27 = { instancePath: instancePath + "/streams/audio/stoppedFor", schemaPath: "#/components/schemas/requestDemand.stream/properties/stoppedFor/const", keyword: "const", params: { allowedValue: "seek-restatement" } };
                                              vErrors === null ? vErrors = [err27] : vErrors.push(err27), errors++;
                                            }
                                            var valid7 = _errs34 === errors;
                                          } else
                                            var valid7 = !0;
                                      }
                                    }
                                  }
                                }
                              }
                              var valid3 = _errs24 === errors;
                            } else
                              var valid3 = !0;
                        }
                      }
                    } else {
                      let err28 = { instancePath: instancePath + "/streams", schemaPath: "#/oneOf/0/properties/streams/type", keyword: "type", params: { type: "object" } };
                      vErrors === null ? vErrors = [err28] : vErrors.push(err28), errors++;
                    }
                  var valid1 = _errs10 === errors;
                } else
                  var valid1 = !0;
                if (valid1) {
                  if (data.open !== void 0) {
                    let data14 = data.open, _errs35 = errors;
                    if (errors === _errs35)
                      if (Array.isArray(data14))
                        if (data14.length > 64) {
                          let err29 = { instancePath: instancePath + "/open", schemaPath: "#/oneOf/0/properties/open/maxItems", keyword: "maxItems", params: { limit: 64 } };
                          vErrors === null ? vErrors = [err29] : vErrors.push(err29), errors++;
                        } else {
                          var valid8 = !0;
                          let len0 = data14.length;
                          for (let i0 = 0; i0 < len0; i0++) {
                            let _errs37 = errors;
                            validate133(data14[i0], { instancePath: instancePath + "/open/" + i0, parentData: data14, parentDataProperty: i0, rootData }) || (vErrors = vErrors === null ? validate133.errors : vErrors.concat(validate133.errors), errors = vErrors.length);
                            var valid8 = _errs37 === errors;
                            if (!valid8)
                              break;
                          }
                        }
                      else {
                        let err30 = { instancePath: instancePath + "/open", schemaPath: "#/oneOf/0/properties/open/type", keyword: "type", params: { type: "array" } };
                        vErrors === null ? vErrors = [err30] : vErrors.push(err30), errors++;
                      }
                    var valid1 = _errs35 === errors;
                  } else
                    var valid1 = !0;
                  if (valid1) {
                    if (data.closed !== void 0) {
                      let data16 = data.closed, _errs38 = errors;
                      if (errors === _errs38)
                        if (Array.isArray(data16))
                          if (data16.length > 64) {
                            let err31 = { instancePath: instancePath + "/closed", schemaPath: "#/oneOf/0/properties/closed/maxItems", keyword: "maxItems", params: { limit: 64 } };
                            vErrors === null ? vErrors = [err31] : vErrors.push(err31), errors++;
                          } else {
                            var valid9 = !0;
                            let len1 = data16.length;
                            for (let i1 = 0; i1 < len1; i1++) {
                              let _errs40 = errors;
                              validate135(data16[i1], { instancePath: instancePath + "/closed/" + i1, parentData: data16, parentDataProperty: i1, rootData }) || (vErrors = vErrors === null ? validate135.errors : vErrors.concat(validate135.errors), errors = vErrors.length);
                              var valid9 = _errs40 === errors;
                              if (!valid9)
                                break;
                            }
                          }
                        else {
                          let err32 = { instancePath: instancePath + "/closed", schemaPath: "#/oneOf/0/properties/closed/type", keyword: "type", params: { type: "array" } };
                          vErrors === null ? vErrors = [err32] : vErrors.push(err32), errors++;
                        }
                      var valid1 = _errs38 === errors;
                    } else
                      var valid1 = !0;
                    if (valid1)
                      if (data.cut !== void 0) {
                        let data18 = data.cut, _errs41 = errors;
                        if (errors === _errs41)
                          if (data18 && typeof data18 == "object" && !Array.isArray(data18)) {
                            let missing4;
                            if (data18.open === void 0 && (missing4 = "open") || data18.closed === void 0 && (missing4 = "closed")) {
                              let err33 = { instancePath: instancePath + "/cut", schemaPath: "#/oneOf/0/properties/cut/required", keyword: "required", params: { missingProperty: missing4 } };
                              vErrors === null ? vErrors = [err33] : vErrors.push(err33), errors++;
                            } else {
                              let _errs43 = errors;
                              for (let key4 in data18)
                                if (!(key4 === "open" || key4 === "closed")) {
                                  let err34 = { instancePath: instancePath + "/cut", schemaPath: "#/oneOf/0/properties/cut/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key4 } };
                                  vErrors === null ? vErrors = [err34] : vErrors.push(err34), errors++;
                                  break;
                                }
                              if (_errs43 === errors) {
                                if (data18.open !== void 0) {
                                  let data19 = data18.open, _errs44 = errors, _errs45 = errors;
                                  if (!(typeof data19 == "number" && !(data19 % 1) && !isNaN(data19) && isFinite(data19))) {
                                    let err35 = { instancePath: instancePath + "/cut/open", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } };
                                    vErrors === null ? vErrors = [err35] : vErrors.push(err35), errors++;
                                  }
                                  if (errors === _errs45 && typeof data19 == "number" && isFinite(data19) && (data19 < 0 || isNaN(data19))) {
                                    let err36 = { instancePath: instancePath + "/cut/open", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                    vErrors === null ? vErrors = [err36] : vErrors.push(err36), errors++;
                                  }
                                  var valid10 = _errs44 === errors;
                                } else
                                  var valid10 = !0;
                                if (valid10)
                                  if (data18.closed !== void 0) {
                                    let data20 = data18.closed, _errs47 = errors, _errs48 = errors;
                                    if (!(typeof data20 == "number" && !(data20 % 1) && !isNaN(data20) && isFinite(data20))) {
                                      let err37 = { instancePath: instancePath + "/cut/closed", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } };
                                      vErrors === null ? vErrors = [err37] : vErrors.push(err37), errors++;
                                    }
                                    if (errors === _errs48 && typeof data20 == "number" && isFinite(data20) && (data20 < 0 || isNaN(data20))) {
                                      let err38 = { instancePath: instancePath + "/cut/closed", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                      vErrors === null ? vErrors = [err38] : vErrors.push(err38), errors++;
                                    }
                                    var valid10 = _errs47 === errors;
                                  } else
                                    var valid10 = !0;
                              }
                            }
                          } else {
                            let err39 = { instancePath: instancePath + "/cut", schemaPath: "#/oneOf/0/properties/cut/type", keyword: "type", params: { type: "object" } };
                            vErrors === null ? vErrors = [err39] : vErrors.push(err39), errors++;
                          }
                        var valid1 = _errs41 === errors;
                      } else
                        var valid1 = !0;
                  }
                }
              }
            }
          }
        }
      }
    } else {
      let err40 = { instancePath, schemaPath: "#/oneOf/0/type", keyword: "type", params: { type: "object" } };
      vErrors === null ? vErrors = [err40] : vErrors.push(err40), errors++;
    }
  var _valid0 = _errs1 === errors;
  _valid0 && (valid0 = !0, passing0 = 0);
  let _errs50 = errors;
  if (errors === _errs50)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing5;
      if (data.available === void 0 && (missing5 = "available") || data.reason === void 0 && (missing5 = "reason")) {
        let err41 = { instancePath, schemaPath: "#/oneOf/1/required", keyword: "required", params: { missingProperty: missing5 } };
        vErrors === null ? vErrors = [err41] : vErrors.push(err41), errors++;
      } else {
        let _errs52 = errors;
        for (let key5 in data)
          if (!(key5 === "available" || key5 === "reason")) {
            let err42 = { instancePath, schemaPath: "#/oneOf/1/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key5 } };
            vErrors === null ? vErrors = [err42] : vErrors.push(err42), errors++;
            break;
          }
        if (_errs52 === errors) {
          if (data.available !== void 0) {
            let _errs53 = errors;
            if (data.available !== !1) {
              let err43 = { instancePath: instancePath + "/available", schemaPath: "#/oneOf/1/properties/available/const", keyword: "const", params: { allowedValue: !1 } };
              vErrors === null ? vErrors = [err43] : vErrors.push(err43), errors++;
            }
            var valid13 = _errs53 === errors;
          } else
            var valid13 = !0;
          if (valid13)
            if (data.reason !== void 0) {
              let data22 = data.reason, _errs54 = errors;
              if (!(data22 === "http-transport" || data22 === "no-player")) {
                let err44 = { instancePath: instancePath + "/reason", schemaPath: "#/oneOf/1/properties/reason/enum", keyword: "enum", params: { allowedValues: schema134.oneOf[1].properties.reason.enum } };
                vErrors === null ? vErrors = [err44] : vErrors.push(err44), errors++;
              }
              var valid13 = _errs54 === errors;
            } else
              var valid13 = !0;
        }
      }
    } else {
      let err45 = { instancePath, schemaPath: "#/oneOf/1/type", keyword: "type", params: { type: "object" } };
      vErrors === null ? vErrors = [err45] : vErrors.push(err45), errors++;
    }
  var _valid0 = _errs50 === errors;
  if (_valid0 && valid0 ? (valid0 = !1, passing0 = [passing0, 1]) : _valid0 && (valid0 = !0, passing0 = 1), valid0)
    errors = _errs0, vErrors !== null && (_errs0 ? vErrors.length = _errs0 : vErrors = null);
  else {
    let err46 = { instancePath, schemaPath: "#/oneOf", keyword: "oneOf", params: { passingSchemas: passing0 } };
    return vErrors === null ? vErrors = [err46] : vErrors.push(err46), errors++, validate132.errors = vErrors, !1;
  }
  return validate132.errors = vErrors, errors === 0;
}
function validate111(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.seekId === void 0 && (missing0 = "seekId") || data.positionSeconds === void 0 && (missing0 = "positionSeconds") || data.playing === void 0 && (missing0 = "playing") || data.waiting === void 0 && (missing0 = "waiting"))
        return validate111.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!func7.call(schema103.properties, key0)) {
            return validate111.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.seekId !== void 0) {
            let data0 = data.seekId, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate111.errors = [{ instancePath: instancePath + "/seekId", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate111.errors = [{ instancePath: instancePath + "/seekId", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.positionSeconds !== void 0) {
              let data1 = data.positionSeconds, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate111.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate111.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.playing !== void 0) {
                let _errs8 = errors;
                if (typeof data.playing != "boolean")
                  return validate111.errors = [{ instancePath: instancePath + "/playing", schemaPath: "#/properties/playing/type", keyword: "type", params: { type: "boolean" } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.waiting !== void 0) {
                  let _errs10 = errors;
                  if (typeof data.waiting != "boolean")
                    return validate111.errors = [{ instancePath: instancePath + "/waiting", schemaPath: "#/properties/waiting/type", keyword: "type", params: { type: "boolean" } }], !1;
                  var valid0 = _errs10 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.sessionId !== void 0) {
                    let data4 = data.sessionId, _errs12 = errors;
                    if (errors === _errs12)
                      if (typeof data4 == "string") {
                        if (func2(data4) > 256)
                          return validate111.errors = [{ instancePath: instancePath + "/sessionId", schemaPath: "#/properties/sessionId/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                        if (func2(data4) < 1)
                          return validate111.errors = [{ instancePath: instancePath + "/sessionId", schemaPath: "#/properties/sessionId/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                      } else
                        return validate111.errors = [{ instancePath: instancePath + "/sessionId", schemaPath: "#/properties/sessionId/type", keyword: "type", params: { type: "string" } }], !1;
                    var valid0 = _errs12 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.onScreen !== void 0) {
                      let _errs14 = errors;
                      if (typeof data.onScreen != "boolean")
                        return validate111.errors = [{ instancePath: instancePath + "/onScreen", schemaPath: "#/properties/onScreen/type", keyword: "type", params: { type: "boolean" } }], !1;
                      var valid0 = _errs14 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.inPictureInPicture !== void 0) {
                        let _errs16 = errors;
                        if (typeof data.inPictureInPicture != "boolean")
                          return validate111.errors = [{ instancePath: instancePath + "/inPictureInPicture", schemaPath: "#/properties/inPictureInPicture/type", keyword: "type", params: { type: "boolean" } }], !1;
                        var valid0 = _errs16 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0) {
                        if (data.bufferedAheadSec !== void 0) {
                          let data7 = data.bufferedAheadSec, _errs18 = errors;
                          if (errors === errors)
                            if (typeof data7 == "number" && isFinite(data7)) {
                              if (data7 < 0 || isNaN(data7))
                                return validate111.errors = [{ instancePath: instancePath + "/bufferedAheadSec", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                            } else
                              return validate111.errors = [{ instancePath: instancePath + "/bufferedAheadSec", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid0 = _errs18 === errors;
                        } else
                          var valid0 = !0;
                        if (valid0) {
                          if (data.bufferLimitSeconds !== void 0) {
                            let data8 = data.bufferLimitSeconds, _errs21 = errors;
                            if (errors === errors)
                              if (typeof data8 == "number" && isFinite(data8)) {
                                if (data8 < 0 || isNaN(data8))
                                  return validate111.errors = [{ instancePath: instancePath + "/bufferLimitSeconds", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                              } else
                                return validate111.errors = [{ instancePath: instancePath + "/bufferLimitSeconds", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                            var valid0 = _errs21 === errors;
                          } else
                            var valid0 = !0;
                          if (valid0) {
                            if (data.bufferedRanges !== void 0) {
                              let data9 = data.bufferedRanges, _errs24 = errors;
                              if (errors === _errs24)
                                if (data9 && typeof data9 == "object" && !Array.isArray(data9)) {
                                  let _errs26 = errors;
                                  for (let key1 in data9)
                                    if (!(key1 === "video" || key1 === "audio" || key1 === "media" || key1 === "timestampOffsets")) {
                                      return validate111.errors = [{ instancePath: instancePath + "/bufferedRanges", schemaPath: "#/properties/bufferedRanges/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                      break;
                                    }
                                  if (_errs26 === errors) {
                                    if (data9.video !== void 0) {
                                      let _errs27 = errors;
                                      validate112(data9.video, { instancePath: instancePath + "/bufferedRanges/video", parentData: data9, parentDataProperty: "video", rootData }) || (vErrors = vErrors === null ? validate112.errors : vErrors.concat(validate112.errors), errors = vErrors.length);
                                      var valid5 = _errs27 === errors;
                                    } else
                                      var valid5 = !0;
                                    if (valid5) {
                                      if (data9.audio !== void 0) {
                                        let _errs28 = errors;
                                        validate112(data9.audio, { instancePath: instancePath + "/bufferedRanges/audio", parentData: data9, parentDataProperty: "audio", rootData }) || (vErrors = vErrors === null ? validate112.errors : vErrors.concat(validate112.errors), errors = vErrors.length);
                                        var valid5 = _errs28 === errors;
                                      } else
                                        var valid5 = !0;
                                      if (valid5) {
                                        if (data9.media !== void 0) {
                                          let _errs29 = errors;
                                          validate112(data9.media, { instancePath: instancePath + "/bufferedRanges/media", parentData: data9, parentDataProperty: "media", rootData }) || (vErrors = vErrors === null ? validate112.errors : vErrors.concat(validate112.errors), errors = vErrors.length);
                                          var valid5 = _errs29 === errors;
                                        } else
                                          var valid5 = !0;
                                        if (valid5)
                                          if (data9.timestampOffsets !== void 0) {
                                            let data13 = data9.timestampOffsets, _errs30 = errors;
                                            if (errors === _errs30)
                                              if (data13 && typeof data13 == "object" && !Array.isArray(data13)) {
                                                let _errs32 = errors;
                                                for (let key2 in data13)
                                                  if (!(key2 === "video" || key2 === "audio")) {
                                                    return validate111.errors = [{ instancePath: instancePath + "/bufferedRanges/timestampOffsets", schemaPath: "#/properties/bufferedRanges/properties/timestampOffsets/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                                                    break;
                                                  }
                                                if (_errs32 === errors) {
                                                  if (data13.video !== void 0) {
                                                    let data14 = data13.video, _errs33 = errors;
                                                    if (!(typeof data14 == "number" && isFinite(data14)))
                                                      return validate111.errors = [{ instancePath: instancePath + "/bufferedRanges/timestampOffsets/video", schemaPath: "#/properties/bufferedRanges/properties/timestampOffsets/properties/video/type", keyword: "type", params: { type: "number" } }], !1;
                                                    var valid6 = _errs33 === errors;
                                                  } else
                                                    var valid6 = !0;
                                                  if (valid6)
                                                    if (data13.audio !== void 0) {
                                                      let data15 = data13.audio, _errs35 = errors;
                                                      if (!(typeof data15 == "number" && isFinite(data15)))
                                                        return validate111.errors = [{ instancePath: instancePath + "/bufferedRanges/timestampOffsets/audio", schemaPath: "#/properties/bufferedRanges/properties/timestampOffsets/properties/audio/type", keyword: "type", params: { type: "number" } }], !1;
                                                      var valid6 = _errs35 === errors;
                                                    } else
                                                      var valid6 = !0;
                                                }
                                              } else
                                                return validate111.errors = [{ instancePath: instancePath + "/bufferedRanges/timestampOffsets", schemaPath: "#/properties/bufferedRanges/properties/timestampOffsets/type", keyword: "type", params: { type: "object" } }], !1;
                                            var valid5 = _errs30 === errors;
                                          } else
                                            var valid5 = !0;
                                      }
                                    }
                                  }
                                } else
                                  return validate111.errors = [{ instancePath: instancePath + "/bufferedRanges", schemaPath: "#/properties/bufferedRanges/type", keyword: "type", params: { type: "object" } }], !1;
                              var valid0 = _errs24 === errors;
                            } else
                              var valid0 = !0;
                            if (valid0) {
                              if (data.captureClockEpoch !== void 0) {
                                let data16 = data.captureClockEpoch, _errs37 = errors;
                                if (!(typeof data16 == "number" && isFinite(data16)))
                                  return validate111.errors = [{ instancePath: instancePath + "/captureClockEpoch", schemaPath: "#/properties/captureClockEpoch/type", keyword: "type", params: { type: "number" } }], !1;
                                var valid0 = _errs37 === errors;
                              } else
                                var valid0 = !0;
                              if (valid0) {
                                if (data.captureStartedAtBrowser !== void 0) {
                                  let data17 = data.captureStartedAtBrowser, _errs39 = errors;
                                  if (!(typeof data17 == "number" && isFinite(data17)))
                                    return validate111.errors = [{ instancePath: instancePath + "/captureStartedAtBrowser", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
                                  var valid0 = _errs39 === errors;
                                } else
                                  var valid0 = !0;
                                if (valid0) {
                                  if (data.captureCompletedAtBrowser !== void 0) {
                                    let data18 = data.captureCompletedAtBrowser, _errs42 = errors;
                                    if (!(typeof data18 == "number" && isFinite(data18)))
                                      return validate111.errors = [{ instancePath: instancePath + "/captureCompletedAtBrowser", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
                                    var valid0 = _errs42 === errors;
                                  } else
                                    var valid0 = !0;
                                  if (valid0) {
                                    if (data.appendEpoch !== void 0) {
                                      let data19 = data.appendEpoch, _errs45 = errors;
                                      if (errors === _errs45)
                                        if (typeof data19 == "string") {
                                          if (func2(data19) > 256)
                                            return validate111.errors = [{ instancePath: instancePath + "/appendEpoch", schemaPath: "#/properties/appendEpoch/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                                          if (func2(data19) < 1)
                                            return validate111.errors = [{ instancePath: instancePath + "/appendEpoch", schemaPath: "#/properties/appendEpoch/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                                        } else
                                          return validate111.errors = [{ instancePath: instancePath + "/appendEpoch", schemaPath: "#/properties/appendEpoch/type", keyword: "type", params: { type: "string" } }], !1;
                                      var valid0 = _errs45 === errors;
                                    } else
                                      var valid0 = !0;
                                    if (valid0) {
                                      if (data.appendSnapshotAt !== void 0) {
                                        let data20 = data.appendSnapshotAt, _errs47 = errors;
                                        if (!(typeof data20 == "number" && isFinite(data20)))
                                          return validate111.errors = [{ instancePath: instancePath + "/appendSnapshotAt", schemaPath: "#/components/schemas/time/type", keyword: "type", params: { type: "number" } }], !1;
                                        var valid0 = _errs47 === errors;
                                      } else
                                        var valid0 = !0;
                                      if (valid0) {
                                        if (data.appendService !== void 0) {
                                          let _errs50 = errors;
                                          validate116(data.appendService, { instancePath: instancePath + "/appendService", parentData: data, parentDataProperty: "appendService", rootData }) || (vErrors = vErrors === null ? validate116.errors : vErrors.concat(validate116.errors), errors = vErrors.length);
                                          var valid0 = _errs50 === errors;
                                        } else
                                          var valid0 = !0;
                                        if (valid0) {
                                          if (data.fragmentService !== void 0) {
                                            let _errs51 = errors;
                                            validate124(data.fragmentService, { instancePath: instancePath + "/fragmentService", parentData: data, parentDataProperty: "fragmentService", rootData }) || (vErrors = vErrors === null ? validate124.errors : vErrors.concat(validate124.errors), errors = vErrors.length);
                                            var valid0 = _errs51 === errors;
                                          } else
                                            var valid0 = !0;
                                          if (valid0)
                                            if (data.requestDemand !== void 0) {
                                              let _errs52 = errors;
                                              validate132(data.requestDemand, { instancePath: instancePath + "/requestDemand", parentData: data, parentDataProperty: "requestDemand", rootData }) || (vErrors = vErrors === null ? validate132.errors : vErrors.concat(validate132.errors), errors = vErrors.length);
                                              var valid0 = _errs52 === errors;
                                            } else
                                              var valid0 = !0;
                                        }
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    } else
      return validate111.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate111.errors = vErrors, errors === 0;
}
function validate110(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate111(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate111.errors : vErrors.concat(validate111.errors), errors = vErrors.length), validate110.errors = vErrors, errors === 0;
}
var check25 = validate139;
function validate139(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (typeof data == "string") {
      if (!pattern0.test(data))
        return validate139.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/viewing/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
    } else
      return validate139.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/viewing/type", keyword: "type", params: { type: "string" } }], !1;
  return validate139.errors = vErrors, errors === 0;
}
var check26 = validate140;
var schema150 = { type: "object", additionalProperties: !1, required: ["id", "adopted"], properties: { id: { $ref: "#/components/schemas/uuid" }, adopted: { type: "boolean" }, reason: { enum: ["failed"] } } };
function validate141(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.adopted === void 0 && (missing0 = "adopted"))
        return validate141.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "adopted" || key0 === "reason")) {
            return validate141.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate141.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate141.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.adopted !== void 0) {
              let _errs5 = errors;
              if (typeof data.adopted != "boolean")
                return validate141.errors = [{ instancePath: instancePath + "/adopted", schemaPath: "#/properties/adopted/type", keyword: "type", params: { type: "boolean" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.reason !== void 0) {
                let _errs7 = errors;
                if (data.reason !== "failed")
                  return validate141.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/properties/reason/enum", keyword: "enum", params: { allowedValues: schema150.properties.reason.enum } }], !1;
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate141.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate141.errors = vErrors, errors === 0;
}
function validate140(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate141(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate141.errors : vErrors.concat(validate141.errors), errors = vErrors.length), validate140.errors = vErrors, errors === 0;
}
var check27 = validate143;
var schema153 = { type: "object", additionalProperties: !1, required: ["sessionId", "requestedHeight", "requestedUrgent"], properties: { sessionId: { type: "string", minLength: 1, maxLength: 256 }, requestedHeight: { $ref: "#/components/schemas/index" }, requestedUrgent: { type: "boolean" }, minimumBufferSeconds: { $ref: "#/components/schemas/count" }, servingVerdict: { type: "object", additionalProperties: !1, required: ["verdict"], properties: { verdict: { enum: ["fits", "estimated to fit", "does not fit", "no safe bound", "no measurement"] } } } } };
function validate144(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sessionId === void 0 && (missing0 = "sessionId") || data.requestedHeight === void 0 && (missing0 = "requestedHeight") || data.requestedUrgent === void 0 && (missing0 = "requestedUrgent"))
        return validate144.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sessionId" || key0 === "requestedHeight" || key0 === "requestedUrgent" || key0 === "minimumBufferSeconds" || key0 === "servingVerdict")) {
            return validate144.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sessionId !== void 0) {
            let data0 = data.sessionId, _errs2 = errors;
            if (errors === _errs2)
              if (typeof data0 == "string") {
                if (func2(data0) > 256)
                  return validate144.errors = [{ instancePath: instancePath + "/sessionId", schemaPath: "#/properties/sessionId/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                if (func2(data0) < 1)
                  return validate144.errors = [{ instancePath: instancePath + "/sessionId", schemaPath: "#/properties/sessionId/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
              } else
                return validate144.errors = [{ instancePath: instancePath + "/sessionId", schemaPath: "#/properties/sessionId/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.requestedHeight !== void 0) {
              let data1 = data.requestedHeight, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate144.errors = [{ instancePath: instancePath + "/requestedHeight", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number" && isFinite(data1) && (data1 < 0 || isNaN(data1)))
                return validate144.errors = [{ instancePath: instancePath + "/requestedHeight", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.requestedUrgent !== void 0) {
                let _errs7 = errors;
                if (typeof data.requestedUrgent != "boolean")
                  return validate144.errors = [{ instancePath: instancePath + "/requestedUrgent", schemaPath: "#/properties/requestedUrgent/type", keyword: "type", params: { type: "boolean" } }], !1;
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.minimumBufferSeconds !== void 0) {
                  let data3 = data.minimumBufferSeconds, _errs9 = errors;
                  if (errors === errors)
                    if (typeof data3 == "number" && isFinite(data3)) {
                      if (data3 < 0 || isNaN(data3))
                        return validate144.errors = [{ instancePath: instancePath + "/minimumBufferSeconds", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                    } else
                      return validate144.errors = [{ instancePath: instancePath + "/minimumBufferSeconds", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                  var valid0 = _errs9 === errors;
                } else
                  var valid0 = !0;
                if (valid0)
                  if (data.servingVerdict !== void 0) {
                    let data4 = data.servingVerdict, _errs12 = errors;
                    if (errors === _errs12)
                      if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
                        let missing1;
                        if (data4.verdict === void 0 && (missing1 = "verdict"))
                          return validate144.errors = [{ instancePath: instancePath + "/servingVerdict", schemaPath: "#/properties/servingVerdict/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                        {
                          let _errs14 = errors;
                          for (let key1 in data4)
                            if (key1 !== "verdict") {
                              return validate144.errors = [{ instancePath: instancePath + "/servingVerdict", schemaPath: "#/properties/servingVerdict/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                              break;
                            }
                          if (_errs14 === errors && data4.verdict !== void 0) {
                            let data5 = data4.verdict;
                            if (!(data5 === "fits" || data5 === "estimated to fit" || data5 === "does not fit" || data5 === "no safe bound" || data5 === "no measurement"))
                              return validate144.errors = [{ instancePath: instancePath + "/servingVerdict/verdict", schemaPath: "#/properties/servingVerdict/properties/verdict/enum", keyword: "enum", params: { allowedValues: schema153.properties.servingVerdict.properties.verdict.enum } }], !1;
                          }
                        }
                      } else
                        return validate144.errors = [{ instancePath: instancePath + "/servingVerdict", schemaPath: "#/properties/servingVerdict/type", keyword: "type", params: { type: "object" } }], !1;
                    var valid0 = _errs12 === errors;
                  } else
                    var valid0 = !0;
              }
            }
          }
        }
      }
    } else
      return validate144.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate144.errors = vErrors, errors === 0;
}
function validate143(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate144(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate144.errors : vErrors.concat(validate144.errors), errors = vErrors.length), validate143.errors = vErrors, errors === 0;
}
var check28 = validate146;
function validate146(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (Array.isArray(data)) {
      if (data.length > 64)
        return validate146.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/sessions/maxItems", keyword: "maxItems", params: { limit: 64 } }], !1;
      {
        var valid1 = !0;
        let len0 = data.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data0 = data[i0], _errs2 = errors;
          if (errors === _errs2)
            if (typeof data0 == "string") {
              if (func2(data0) > 256)
                return validate146.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/sessions/items/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
              if (func2(data0) < 1)
                return validate146.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/sessions/items/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
            } else
              return validate146.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/sessions/items/type", keyword: "type", params: { type: "string" } }], !1;
          var valid1 = _errs2 === errors;
          if (!valid1)
            break;
        }
      }
    } else
      return validate146.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/sessions/type", keyword: "type", params: { type: "array" } }], !1;
  return validate146.errors = vErrors, errors === 0;
}
var check29 = validate147;
var pattern13 = new RegExp("^(0|[1-9][0-9]*)$", "u");
function validate148(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.tracks === void 0 && (missing0 = "tracks"))
        return validate148.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "chapters" || key0 === "tracks")) {
            return validate148.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.chapters !== void 0) {
            let data0 = data.chapters, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate148.errors = [{ instancePath: instancePath + "/chapters", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate148.errors = [{ instancePath: instancePath + "/chapters", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.tracks !== void 0) {
              let data1 = data.tracks, _errs5 = errors;
              if (errors === _errs5)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let _errs7 = errors;
                  for (let key1 in data1)
                    if (!pattern13.test(key1)) {
                      return validate148.errors = [{ instancePath: instancePath + "/tracks", schemaPath: "#/properties/tracks/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                      break;
                    }
                  if (_errs7 === errors) {
                    var valid2 = !0;
                    for (let key2 in data1)
                      if (pattern13.test(key2)) {
                        let data2 = data1[key2], _errs8 = errors;
                        if (errors === errors)
                          if (typeof data2 == "string") {
                            if (!pattern0.test(data2))
                              return validate148.errors = [{ instancePath: instancePath + "/tracks/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
                          } else
                            return validate148.errors = [{ instancePath: instancePath + "/tracks/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs8 === errors;
                        if (!valid2)
                          break;
                      }
                  }
                } else
                  return validate148.errors = [{ instancePath: instancePath + "/tracks", schemaPath: "#/properties/tracks/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate148.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate148.errors = vErrors, errors === 0;
}
function validate147(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate148(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate148.errors : vErrors.concat(validate148.errors), errors = vErrors.length), validate147.errors = vErrors, errors === 0;
}
var check30 = validate150;
var schema163 = { type: "object", description: "The reading of the file's chapters.", additionalProperties: !1, required: ["state", "complete"], properties: { state: { enum: ["pending", "available", "absent", "unsupported", "error"] }, complete: { type: "boolean" }, reason: { $ref: "#/components/schemas/name" } } };
function validate151(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.state === void 0 && (missing0 = "state") || data.complete === void 0 && (missing0 = "complete"))
        return validate151.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "state" || key0 === "complete" || key0 === "reason")) {
            return validate151.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.state !== void 0) {
            let data0 = data.state, _errs2 = errors;
            if (!(data0 === "pending" || data0 === "available" || data0 === "absent" || data0 === "unsupported" || data0 === "error"))
              return validate151.errors = [{ instancePath: instancePath + "/state", schemaPath: "#/properties/state/enum", keyword: "enum", params: { allowedValues: schema163.properties.state.enum } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.complete !== void 0) {
              let _errs3 = errors;
              if (typeof data.complete != "boolean")
                return validate151.errors = [{ instancePath: instancePath + "/complete", schemaPath: "#/properties/complete/type", keyword: "type", params: { type: "boolean" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.reason !== void 0) {
                let data2 = data.reason, _errs5 = errors;
                if (errors === errors)
                  if (typeof data2 == "string") {
                    if (func2(data2) > 256)
                      return validate151.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                    if (func2(data2) < 1)
                      return validate151.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                  } else
                    return validate151.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs5 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate151.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate151.errors = vErrors, errors === 0;
}
function validate150(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate151(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate151.errors : vErrors.concat(validate151.errors), errors = vErrors.length), validate150.errors = vErrors, errors === 0;
}
var check31 = validate153;
function validate154(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.clusters === void 0 && (missing0 = "clusters") || data.cut === void 0 && (missing0 = "cut"))
        return validate154.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "clusters" || key0 === "cut" || key0 === "detectedLanguage")) {
            return validate154.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.clusters !== void 0) {
            let data0 = data.clusters, _errs2 = errors, _errs3 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0)))
              return validate154.errors = [{ instancePath: instancePath + "/clusters", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs3 && typeof data0 == "number" && isFinite(data0) && (data0 < 0 || isNaN(data0)))
              return validate154.errors = [{ instancePath: instancePath + "/clusters", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.cut !== void 0) {
              let _errs5 = errors;
              if (typeof data.cut != "boolean")
                return validate154.errors = [{ instancePath: instancePath + "/cut", schemaPath: "#/properties/cut/type", keyword: "type", params: { type: "boolean" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.detectedLanguage !== void 0) {
                let data2 = data.detectedLanguage, _errs7 = errors;
                if (errors === _errs7)
                  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                    let missing1;
                    if (data2.code === void 0 && (missing1 = "code") || data2.name === void 0 && (missing1 = "name"))
                      return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage", schemaPath: "#/properties/detectedLanguage/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                    {
                      let _errs9 = errors;
                      for (let key1 in data2)
                        if (!(key1 === "code" || key1 === "name")) {
                          return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage", schemaPath: "#/properties/detectedLanguage/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                          break;
                        }
                      if (_errs9 === errors) {
                        if (data2.code !== void 0) {
                          let data3 = data2.code, _errs10 = errors;
                          if (errors === errors)
                            if (typeof data3 == "string") {
                              if (func2(data3) > 256)
                                return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage/code", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                              if (func2(data3) < 1)
                                return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage/code", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                            } else
                              return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage/code", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid2 = _errs10 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2)
                          if (data2.name !== void 0) {
                            let data4 = data2.name, _errs13 = errors;
                            if (errors === errors)
                              if (typeof data4 == "string") {
                                if (func2(data4) > 256)
                                  return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage/name", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                                if (func2(data4) < 1)
                                  return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage/name", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                              } else
                                return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage/name", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid2 = _errs13 === errors;
                          } else
                            var valid2 = !0;
                      }
                    }
                  } else
                    return validate154.errors = [{ instancePath: instancePath + "/detectedLanguage", schemaPath: "#/properties/detectedLanguage/type", keyword: "type", params: { type: "object" } }], !1;
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate154.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate154.errors = vErrors, errors === 0;
}
function validate153(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate154(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate154.errors : vErrors.concat(validate154.errors), errors = vErrors.length), validate153.errors = vErrors, errors === 0;
}
var check32 = validate156;
function validate158(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.start === void 0 && (missing0 = "start") || data.end === void 0 && (missing0 = "end") || data.text === void 0 && (missing0 = "text"))
        return validate158.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "start" || key0 === "end" || key0 === "text")) {
            return validate158.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.start !== void 0) {
            let data0 = data.start, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "number" && isFinite(data0)) {
                if (data0 < 0 || isNaN(data0))
                  return validate158.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              } else
                return validate158.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.end !== void 0) {
              let data1 = data.end, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate158.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate158.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.text !== void 0) {
                let data2 = data.text, _errs8 = errors;
                if (errors === _errs8)
                  if (typeof data2 == "string") {
                    if (func2(data2) > 8192)
                      return validate158.errors = [{ instancePath: instancePath + "/text", schemaPath: "#/properties/text/maxLength", keyword: "maxLength", params: { limit: 8192 } }], !1;
                  } else
                    return validate158.errors = [{ instancePath: instancePath + "/text", schemaPath: "#/properties/text/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate158.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate158.errors = vErrors, errors === 0;
}
function validate157(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.cue === void 0 && (missing0 = "cue"))
        return validate157.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "cue") {
            return validate157.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.cue !== void 0) {
          let data0 = data.cue, _errs3 = errors, valid1 = !1, passing0 = null, _errs4 = errors;
          validate158(data0, { instancePath: instancePath + "/cue", parentData: data, parentDataProperty: "cue", rootData }) || (vErrors = vErrors === null ? validate158.errors : vErrors.concat(validate158.errors), errors = vErrors.length);
          var _valid0 = _errs4 === errors;
          _valid0 && (valid1 = !0, passing0 = 0);
          let _errs5 = errors;
          if (errors === errors)
            if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
              let missing1;
              if (data0.withdrawn === void 0 && (missing1 = "withdrawn")) {
                let err0 = { instancePath: instancePath + "/cue", schemaPath: "#/components/schemas/withdrawn/required", keyword: "required", params: { missingProperty: missing1 } };
                vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
              } else {
                let _errs8 = errors;
                for (let key1 in data0)
                  if (key1 !== "withdrawn") {
                    let err1 = { instancePath: instancePath + "/cue", schemaPath: "#/components/schemas/withdrawn/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } };
                    vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
                    break;
                  }
                if (_errs8 === errors && data0.withdrawn !== void 0 && data0.withdrawn !== !0) {
                  let err2 = { instancePath: instancePath + "/cue/withdrawn", schemaPath: "#/components/schemas/withdrawn/properties/withdrawn/const", keyword: "const", params: { allowedValue: !0 } };
                  vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++;
                }
              }
            } else {
              let err3 = { instancePath: instancePath + "/cue", schemaPath: "#/components/schemas/withdrawn/type", keyword: "type", params: { type: "object" } };
              vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
            }
          var _valid0 = _errs5 === errors;
          if (_valid0 && valid1 ? (valid1 = !1, passing0 = [passing0, 1]) : _valid0 && (valid1 = !0, passing0 = 1), valid1)
            errors = _errs3, vErrors !== null && (_errs3 ? vErrors.length = _errs3 : vErrors = null);
          else {
            let err4 = { instancePath: instancePath + "/cue", schemaPath: "#/properties/cue/oneOf", keyword: "oneOf", params: { passingSchemas: passing0 } };
            return vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++, validate157.errors = vErrors, !1;
          }
        }
      }
    } else
      return validate157.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate157.errors = vErrors, errors === 0;
}
function validate156(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate157(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate157.errors : vErrors.concat(validate157.errors), errors = vErrors.length), validate156.errors = vErrors, errors === 0;
}
var check33 = validate161;
var schema178 = { type: "object", additionalProperties: !1, required: ["id", "order", "startSeconds", "type", "title"], properties: { id: { $ref: "#/components/schemas/name" }, parentId: { $ref: "#/components/schemas/name" }, order: { $ref: "#/components/schemas/index" }, startSeconds: { $ref: "#/components/schemas/position" }, endSeconds: { $ref: "#/components/schemas/position" }, displayEndSeconds: { $ref: "#/components/schemas/position" }, type: { enum: ["chapter", "opening", "ending", "credits", "post-credits"] }, title: { type: "string", maxLength: 8192, description: "At most 8 192 bytes in UTF-8, which replica.js counts." } } };
function validate163(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.order === void 0 && (missing0 = "order") || data.startSeconds === void 0 && (missing0 = "startSeconds") || data.type === void 0 && (missing0 = "type") || data.title === void 0 && (missing0 = "title"))
        return validate163.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "parentId" || key0 === "order" || key0 === "startSeconds" || key0 === "endSeconds" || key0 === "displayEndSeconds" || key0 === "type" || key0 === "title")) {
            return validate163.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (func2(data0) > 256)
                  return validate163.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                if (func2(data0) < 1)
                  return validate163.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
              } else
                return validate163.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.parentId !== void 0) {
              let data1 = data.parentId, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "string") {
                  if (func2(data1) > 256)
                    return validate163.errors = [{ instancePath: instancePath + "/parentId", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                  if (func2(data1) < 1)
                    return validate163.errors = [{ instancePath: instancePath + "/parentId", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                } else
                  return validate163.errors = [{ instancePath: instancePath + "/parentId", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.order !== void 0) {
                let data2 = data.order, _errs8 = errors, _errs9 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2) && isFinite(data2)))
                  return validate163.errors = [{ instancePath: instancePath + "/order", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                if (errors === _errs9 && typeof data2 == "number" && isFinite(data2) && (data2 < 0 || isNaN(data2)))
                  return validate163.errors = [{ instancePath: instancePath + "/order", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.startSeconds !== void 0) {
                  let data3 = data.startSeconds, _errs11 = errors;
                  if (errors === errors)
                    if (typeof data3 == "number" && isFinite(data3)) {
                      if (data3 < 0 || isNaN(data3))
                        return validate163.errors = [{ instancePath: instancePath + "/startSeconds", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                    } else
                      return validate163.errors = [{ instancePath: instancePath + "/startSeconds", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
                  var valid0 = _errs11 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.endSeconds !== void 0) {
                    let data4 = data.endSeconds, _errs14 = errors;
                    if (errors === errors)
                      if (typeof data4 == "number" && isFinite(data4)) {
                        if (data4 < 0 || isNaN(data4))
                          return validate163.errors = [{ instancePath: instancePath + "/endSeconds", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                      } else
                        return validate163.errors = [{ instancePath: instancePath + "/endSeconds", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
                    var valid0 = _errs14 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.displayEndSeconds !== void 0) {
                      let data5 = data.displayEndSeconds, _errs17 = errors;
                      if (errors === errors)
                        if (typeof data5 == "number" && isFinite(data5)) {
                          if (data5 < 0 || isNaN(data5))
                            return validate163.errors = [{ instancePath: instancePath + "/displayEndSeconds", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        } else
                          return validate163.errors = [{ instancePath: instancePath + "/displayEndSeconds", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
                      var valid0 = _errs17 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.type !== void 0) {
                        let data6 = data.type, _errs20 = errors;
                        if (!(data6 === "chapter" || data6 === "opening" || data6 === "ending" || data6 === "credits" || data6 === "post-credits"))
                          return validate163.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/enum", keyword: "enum", params: { allowedValues: schema178.properties.type.enum } }], !1;
                        var valid0 = _errs20 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0)
                        if (data.title !== void 0) {
                          let data7 = data.title, _errs21 = errors;
                          if (errors === _errs21)
                            if (typeof data7 == "string") {
                              if (func2(data7) > 8192)
                                return validate163.errors = [{ instancePath: instancePath + "/title", schemaPath: "#/properties/title/maxLength", keyword: "maxLength", params: { limit: 8192 } }], !1;
                            } else
                              return validate163.errors = [{ instancePath: instancePath + "/title", schemaPath: "#/properties/title/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid0 = _errs21 === errors;
                        } else
                          var valid0 = !0;
                    }
                  }
                }
              }
            }
          }
        }
      }
    } else
      return validate163.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate163.errors = vErrors, errors === 0;
}
function validate162(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.chapter === void 0 && (missing0 = "chapter"))
        return validate162.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "chapter") {
            return validate162.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.chapter !== void 0) {
          let data0 = data.chapter, _errs3 = errors, valid1 = !1, passing0 = null, _errs4 = errors;
          validate163(data0, { instancePath: instancePath + "/chapter", parentData: data, parentDataProperty: "chapter", rootData }) || (vErrors = vErrors === null ? validate163.errors : vErrors.concat(validate163.errors), errors = vErrors.length);
          var _valid0 = _errs4 === errors;
          _valid0 && (valid1 = !0, passing0 = 0);
          let _errs5 = errors;
          if (errors === errors)
            if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
              let missing1;
              if (data0.withdrawn === void 0 && (missing1 = "withdrawn")) {
                let err0 = { instancePath: instancePath + "/chapter", schemaPath: "#/components/schemas/withdrawn/required", keyword: "required", params: { missingProperty: missing1 } };
                vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
              } else {
                let _errs8 = errors;
                for (let key1 in data0)
                  if (key1 !== "withdrawn") {
                    let err1 = { instancePath: instancePath + "/chapter", schemaPath: "#/components/schemas/withdrawn/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } };
                    vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
                    break;
                  }
                if (_errs8 === errors && data0.withdrawn !== void 0 && data0.withdrawn !== !0) {
                  let err2 = { instancePath: instancePath + "/chapter/withdrawn", schemaPath: "#/components/schemas/withdrawn/properties/withdrawn/const", keyword: "const", params: { allowedValue: !0 } };
                  vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++;
                }
              }
            } else {
              let err3 = { instancePath: instancePath + "/chapter", schemaPath: "#/components/schemas/withdrawn/type", keyword: "type", params: { type: "object" } };
              vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
            }
          var _valid0 = _errs5 === errors;
          if (_valid0 && valid1 ? (valid1 = !1, passing0 = [passing0, 1]) : _valid0 && (valid1 = !0, passing0 = 1), valid1)
            errors = _errs3, vErrors !== null && (_errs3 ? vErrors.length = _errs3 : vErrors = null);
          else {
            let err4 = { instancePath: instancePath + "/chapter", schemaPath: "#/properties/chapter/oneOf", keyword: "oneOf", params: { passingSchemas: passing0 } };
            return vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++, validate162.errors = vErrors, !1;
          }
        }
      }
    } else
      return validate162.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate162.errors = vErrors, errors === 0;
}
function validate161(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate162(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate162.errors : vErrors.concat(validate162.errors), errors = vErrors.length), validate161.errors = vErrors, errors === 0;
}
var check34 = validate166;
function validate166(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return typeof data != "boolean" ? (validate166.errors = [{ instancePath, schemaPath: "contract#/components/schemas/server.sync.values/properties/leaving/type", keyword: "type", params: { type: "boolean" } }], !1) : (validate166.errors = vErrors, errors === 0);
}
var check35 = validate167;
var schema191 = { type: "object", description: "Its JSON text has at most the bytes that bounds.js states.", additionalProperties: !1, required: ["id", "proxyId", "role", "description", "candidates"], properties: { id: { $ref: "#/components/schemas/uuid" }, proxyId: { $ref: "#/components/schemas/name" }, role: { enum: ["media", "control"] }, description: { type: "object", description: "RTCSessionDescriptionInit.", additionalProperties: !1, required: ["type", "sdp"], properties: { type: { const: "offer" }, sdp: { $ref: "#/components/schemas/sdp" } } }, candidates: { $ref: "#/components/schemas/candidates" }, openingTrace: { const: !0, description: "The page observes the opening of this connection." } } };
function validate170(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (Array.isArray(data)) {
      if (data.length > 64)
        return validate170.errors = [{ instancePath, schemaPath: "#/maxItems", keyword: "maxItems", params: { limit: 64 } }], !1;
      {
        var valid0 = !0;
        let len0 = data.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data0 = data[i0], _errs1 = errors;
          if (errors === _errs1)
            if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
              let missing0;
              if (data0.candidate === void 0 && (missing0 = "candidate") || data0.sdpMid === void 0 && (missing0 = "sdpMid"))
                return validate170.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/items/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
              {
                let _errs3 = errors;
                for (let key0 in data0)
                  if (!(key0 === "candidate" || key0 === "sdpMid")) {
                    return validate170.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                    break;
                  }
                if (_errs3 === errors) {
                  if (data0.candidate !== void 0) {
                    let data1 = data0.candidate, _errs4 = errors;
                    if (errors === _errs4)
                      if (typeof data1 == "string") {
                        if (func2(data1) > 512)
                          return validate170.errors = [{ instancePath: instancePath + "/" + i0 + "/candidate", schemaPath: "#/items/properties/candidate/maxLength", keyword: "maxLength", params: { limit: 512 } }], !1;
                      } else
                        return validate170.errors = [{ instancePath: instancePath + "/" + i0 + "/candidate", schemaPath: "#/items/properties/candidate/type", keyword: "type", params: { type: "string" } }], !1;
                    var valid1 = _errs4 === errors;
                  } else
                    var valid1 = !0;
                  if (valid1)
                    if (data0.sdpMid !== void 0) {
                      let data2 = data0.sdpMid, _errs6 = errors;
                      if (errors === errors)
                        if (typeof data2 == "string") {
                          if (func2(data2) > 256)
                            return validate170.errors = [{ instancePath: instancePath + "/" + i0 + "/sdpMid", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                          if (func2(data2) < 1)
                            return validate170.errors = [{ instancePath: instancePath + "/" + i0 + "/sdpMid", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                        } else
                          return validate170.errors = [{ instancePath: instancePath + "/" + i0 + "/sdpMid", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
                      var valid1 = _errs6 === errors;
                    } else
                      var valid1 = !0;
                }
              }
            } else
              return validate170.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/items/type", keyword: "type", params: { type: "object" } }], !1;
          var valid0 = _errs1 === errors;
          if (!valid0)
            break;
        }
      }
    } else
      return validate170.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "array" } }], !1;
  return validate170.errors = vErrors, errors === 0;
}
function validate169(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.proxyId === void 0 && (missing0 = "proxyId") || data.role === void 0 && (missing0 = "role") || data.description === void 0 && (missing0 = "description") || data.candidates === void 0 && (missing0 = "candidates"))
        return validate169.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "proxyId" || key0 === "role" || key0 === "description" || key0 === "candidates" || key0 === "openingTrace")) {
            return validate169.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate169.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate169.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.proxyId !== void 0) {
              let data1 = data.proxyId, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "string") {
                  if (func2(data1) > 256)
                    return validate169.errors = [{ instancePath: instancePath + "/proxyId", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                  if (func2(data1) < 1)
                    return validate169.errors = [{ instancePath: instancePath + "/proxyId", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                } else
                  return validate169.errors = [{ instancePath: instancePath + "/proxyId", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.role !== void 0) {
                let data2 = data.role, _errs8 = errors;
                if (!(data2 === "media" || data2 === "control"))
                  return validate169.errors = [{ instancePath: instancePath + "/role", schemaPath: "#/properties/role/enum", keyword: "enum", params: { allowedValues: schema191.properties.role.enum } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.description !== void 0) {
                  let data3 = data.description, _errs9 = errors;
                  if (errors === _errs9)
                    if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                      let missing1;
                      if (data3.type === void 0 && (missing1 = "type") || data3.sdp === void 0 && (missing1 = "sdp"))
                        return validate169.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                      {
                        let _errs11 = errors;
                        for (let key1 in data3)
                          if (!(key1 === "type" || key1 === "sdp")) {
                            return validate169.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                            break;
                          }
                        if (_errs11 === errors) {
                          if (data3.type !== void 0) {
                            let _errs12 = errors;
                            if (data3.type !== "offer")
                              return validate169.errors = [{ instancePath: instancePath + "/description/type", schemaPath: "#/properties/description/properties/type/const", keyword: "const", params: { allowedValue: "offer" } }], !1;
                            var valid3 = _errs12 === errors;
                          } else
                            var valid3 = !0;
                          if (valid3)
                            if (data3.sdp !== void 0) {
                              let data5 = data3.sdp, _errs13 = errors;
                              if (errors === errors)
                                if (typeof data5 == "string") {
                                  if (func2(data5) > 4e3)
                                    return validate169.errors = [{ instancePath: instancePath + "/description/sdp", schemaPath: "#/components/schemas/sdp/maxLength", keyword: "maxLength", params: { limit: 4e3 } }], !1;
                                } else
                                  return validate169.errors = [{ instancePath: instancePath + "/description/sdp", schemaPath: "#/components/schemas/sdp/type", keyword: "type", params: { type: "string" } }], !1;
                              var valid3 = _errs13 === errors;
                            } else
                              var valid3 = !0;
                        }
                      }
                    } else
                      return validate169.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/type", keyword: "type", params: { type: "object" } }], !1;
                  var valid0 = _errs9 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.candidates !== void 0) {
                    let _errs16 = errors;
                    validate170(data.candidates, { instancePath: instancePath + "/candidates", parentData: data, parentDataProperty: "candidates", rootData }) || (vErrors = vErrors === null ? validate170.errors : vErrors.concat(validate170.errors), errors = vErrors.length);
                    var valid0 = _errs16 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0)
                    if (data.openingTrace !== void 0) {
                      let _errs17 = errors;
                      if (data.openingTrace !== !0)
                        return validate169.errors = [{ instancePath: instancePath + "/openingTrace", schemaPath: "#/properties/openingTrace/const", keyword: "const", params: { allowedValue: !0 } }], !1;
                      var valid0 = _errs17 === errors;
                    } else
                      var valid0 = !0;
                }
              }
            }
          }
        }
      }
    } else
      return validate169.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate169.errors = vErrors, errors === 0;
}
function validate168(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      if (Object.keys(data).length > 32)
        return validate168.errors = [{ instancePath, schemaPath: "#/maxProperties", keyword: "maxProperties", params: { limit: 32 } }], !1;
      for (let key0 in data) {
        let _errs1 = errors;
        if (errors === errors)
          if (typeof key0 == "string") {
            if (!pattern0.test(key0)) {
              let err0 = { instancePath, schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" }, propertyName: key0 };
              vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
            }
          } else {
            let err1 = { instancePath, schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" }, propertyName: key0 };
            vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
          }
        var valid0 = _errs1 === errors;
        if (!valid0) {
          let err2 = { instancePath, schemaPath: "#/propertyNames", keyword: "propertyNames", params: { propertyName: key0 } };
          return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate168.errors = vErrors, !1;
          break;
        }
      }
      if (valid0)
        for (let key1 in data) {
          let _errs5 = errors;
          validate169(data[key1], { instancePath: instancePath + "/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), parentData: data, parentDataProperty: key1, rootData }) || (vErrors = vErrors === null ? validate169.errors : vErrors.concat(validate169.errors), errors = vErrors.length);
          var valid2 = _errs5 === errors;
          if (!valid2)
            break;
        }
    } else
      return validate168.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate168.errors = vErrors, errors === 0;
}
function validate167(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate168(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate168.errors : vErrors.concat(validate168.errors), errors = vErrors.length), validate167.errors = vErrors, errors === 0;
}
var check36 = validate174;
var schema200 = { type: "object", description: "What a prediction of the heights reads of a file, as far as it is known.", additionalProperties: !1, required: ["width", "height"], properties: { width: { type: "number" }, height: { type: "number" }, fps: { type: ["number", "null"] }, bitrateKbps: { type: ["number", "null"] }, codec: { anyOf: [{ $ref: "#/components/schemas/name" }, { type: "null" }] }, bitDepth: { type: ["number", "null"] }, sourceKey: { anyOf: [{ $ref: "#/components/schemas/name" }, { type: "null" }] }, fileIndex: { anyOf: [{ $ref: "#/components/schemas/index" }, { type: "null" }] } } };
function validate176(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.width === void 0 && (missing0 = "width") || data.height === void 0 && (missing0 = "height"))
        return validate176.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "width" || key0 === "height" || key0 === "fps" || key0 === "bitrateKbps" || key0 === "codec" || key0 === "bitDepth" || key0 === "sourceKey" || key0 === "fileIndex")) {
            return validate176.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.width !== void 0) {
            let data0 = data.width, _errs2 = errors;
            if (!(typeof data0 == "number" && isFinite(data0)))
              return validate176.errors = [{ instancePath: instancePath + "/width", schemaPath: "#/properties/width/type", keyword: "type", params: { type: "number" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.height !== void 0) {
              let data1 = data.height, _errs4 = errors;
              if (!(typeof data1 == "number" && isFinite(data1)))
                return validate176.errors = [{ instancePath: instancePath + "/height", schemaPath: "#/properties/height/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.fps !== void 0) {
                let data2 = data.fps, _errs6 = errors;
                if (!(typeof data2 == "number" && isFinite(data2)) && data2 !== null)
                  return validate176.errors = [{ instancePath: instancePath + "/fps", schemaPath: "#/properties/fps/type", keyword: "type", params: { type: schema200.properties.fps.type } }], !1;
                var valid0 = _errs6 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.bitrateKbps !== void 0) {
                  let data3 = data.bitrateKbps, _errs8 = errors;
                  if (!(typeof data3 == "number" && isFinite(data3)) && data3 !== null)
                    return validate176.errors = [{ instancePath: instancePath + "/bitrateKbps", schemaPath: "#/properties/bitrateKbps/type", keyword: "type", params: { type: schema200.properties.bitrateKbps.type } }], !1;
                  var valid0 = _errs8 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.codec !== void 0) {
                    let data4 = data.codec, _errs10 = errors, _errs11 = errors, valid1 = !1, _errs12 = errors;
                    if (errors === errors)
                      if (typeof data4 == "string") {
                        if (func2(data4) > 256) {
                          let err0 = { instancePath: instancePath + "/codec", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } };
                          vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
                        } else if (func2(data4) < 1) {
                          let err1 = { instancePath: instancePath + "/codec", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } };
                          vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
                        }
                      } else {
                        let err2 = { instancePath: instancePath + "/codec", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } };
                        vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++;
                      }
                    var _valid0 = _errs12 === errors;
                    if (valid1 = valid1 || _valid0, !valid1) {
                      let _errs15 = errors;
                      if (data4 !== null) {
                        let err3 = { instancePath: instancePath + "/codec", schemaPath: "#/properties/codec/anyOf/1/type", keyword: "type", params: { type: "null" } };
                        vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
                      }
                      var _valid0 = _errs15 === errors;
                      valid1 = valid1 || _valid0;
                    }
                    if (valid1)
                      errors = _errs11, vErrors !== null && (_errs11 ? vErrors.length = _errs11 : vErrors = null);
                    else {
                      let err4 = { instancePath: instancePath + "/codec", schemaPath: "#/properties/codec/anyOf", keyword: "anyOf", params: {} };
                      return vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++, validate176.errors = vErrors, !1;
                    }
                    var valid0 = _errs10 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.bitDepth !== void 0) {
                      let data5 = data.bitDepth, _errs17 = errors;
                      if (!(typeof data5 == "number" && isFinite(data5)) && data5 !== null)
                        return validate176.errors = [{ instancePath: instancePath + "/bitDepth", schemaPath: "#/properties/bitDepth/type", keyword: "type", params: { type: schema200.properties.bitDepth.type } }], !1;
                      var valid0 = _errs17 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.sourceKey !== void 0) {
                        let data6 = data.sourceKey, _errs19 = errors, _errs20 = errors, valid3 = !1, _errs21 = errors;
                        if (errors === errors)
                          if (typeof data6 == "string") {
                            if (func2(data6) > 256) {
                              let err5 = { instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } };
                              vErrors === null ? vErrors = [err5] : vErrors.push(err5), errors++;
                            } else if (func2(data6) < 1) {
                              let err6 = { instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } };
                              vErrors === null ? vErrors = [err6] : vErrors.push(err6), errors++;
                            }
                          } else {
                            let err7 = { instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } };
                            vErrors === null ? vErrors = [err7] : vErrors.push(err7), errors++;
                          }
                        var _valid1 = _errs21 === errors;
                        if (valid3 = valid3 || _valid1, !valid3) {
                          let _errs24 = errors;
                          if (data6 !== null) {
                            let err8 = { instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/anyOf/1/type", keyword: "type", params: { type: "null" } };
                            vErrors === null ? vErrors = [err8] : vErrors.push(err8), errors++;
                          }
                          var _valid1 = _errs24 === errors;
                          valid3 = valid3 || _valid1;
                        }
                        if (valid3)
                          errors = _errs20, vErrors !== null && (_errs20 ? vErrors.length = _errs20 : vErrors = null);
                        else {
                          let err9 = { instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/anyOf", keyword: "anyOf", params: {} };
                          return vErrors === null ? vErrors = [err9] : vErrors.push(err9), errors++, validate176.errors = vErrors, !1;
                        }
                        var valid0 = _errs19 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0)
                        if (data.fileIndex !== void 0) {
                          let data7 = data.fileIndex, _errs26 = errors, _errs27 = errors, valid5 = !1, _errs28 = errors, _errs29 = errors;
                          if (!(typeof data7 == "number" && !(data7 % 1) && !isNaN(data7) && isFinite(data7))) {
                            let err10 = { instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } };
                            vErrors === null ? vErrors = [err10] : vErrors.push(err10), errors++;
                          }
                          if (errors === _errs29 && typeof data7 == "number" && isFinite(data7) && (data7 < 0 || isNaN(data7))) {
                            let err11 = { instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                            vErrors === null ? vErrors = [err11] : vErrors.push(err11), errors++;
                          }
                          var _valid2 = _errs28 === errors;
                          if (valid5 = valid5 || _valid2, !valid5) {
                            let _errs31 = errors;
                            if (data7 !== null) {
                              let err12 = { instancePath: instancePath + "/fileIndex", schemaPath: "#/properties/fileIndex/anyOf/1/type", keyword: "type", params: { type: "null" } };
                              vErrors === null ? vErrors = [err12] : vErrors.push(err12), errors++;
                            }
                            var _valid2 = _errs31 === errors;
                            valid5 = valid5 || _valid2;
                          }
                          if (valid5)
                            errors = _errs27, vErrors !== null && (_errs27 ? vErrors.length = _errs27 : vErrors = null);
                          else {
                            let err13 = { instancePath: instancePath + "/fileIndex", schemaPath: "#/properties/fileIndex/anyOf", keyword: "anyOf", params: {} };
                            return vErrors === null ? vErrors = [err13] : vErrors.push(err13), errors++, validate176.errors = vErrors, !1;
                          }
                          var valid0 = _errs26 === errors;
                        } else
                          var valid0 = !0;
                    }
                  }
                }
              }
            }
          }
        }
      }
    } else
      return validate176.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate176.errors = vErrors, errors === 0;
}
function validate175(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      if (Object.keys(data).length > 32)
        return validate175.errors = [{ instancePath, schemaPath: "#/maxProperties", keyword: "maxProperties", params: { limit: 32 } }], !1;
      for (let key0 in data) {
        let _errs1 = errors;
        if (errors === errors)
          if (typeof key0 == "string") {
            if (!pattern0.test(key0)) {
              let err0 = { instancePath, schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" }, propertyName: key0 };
              vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
            }
          } else {
            let err1 = { instancePath, schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" }, propertyName: key0 };
            vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
          }
        var valid0 = _errs1 === errors;
        if (!valid0) {
          let err2 = { instancePath, schemaPath: "#/propertyNames", keyword: "propertyNames", params: { propertyName: key0 } };
          return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate175.errors = vErrors, !1;
          break;
        }
      }
      if (valid0)
        for (let key1 in data) {
          let _errs5 = errors;
          validate176(data[key1], { instancePath: instancePath + "/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), parentData: data, parentDataProperty: key1, rootData }) || (vErrors = vErrors === null ? validate176.errors : vErrors.concat(validate176.errors), errors = vErrors.length);
          var valid2 = _errs5 === errors;
          if (!valid2)
            break;
        }
    } else
      return validate175.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate175.errors = vErrors, errors === 0;
}
function validate174(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate175(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate175.errors : vErrors.concat(validate175.errors), errors = vErrors.length), validate174.errors = vErrors, errors === 0;
}
var check37 = validate179;
var schema205 = { type: "object", description: "What a proxy says of itself. Its JSON text has at most the bytes that bounds.js states.", additionalProperties: !1, required: ["metrics", "holds"], properties: { metrics: { type: "object", additionalProperties: !1, properties: { cpuLoad: { type: "number" }, memFree: { type: "number" }, encodeSpeedX: { type: ["number", "null"] }, encodeOccupiedCostSec: { type: "number" }, takesBodyBytes: { type: "number" }, takesValues: { type: "number" } } }, holds: { type: "array", description: "The films this proxy holds.", items: { type: "object", additionalProperties: !1, required: ["infoHash", "progress", "bytes"], properties: { infoHash: { $ref: "#/components/schemas/name" }, progress: { type: ["number", "null"] }, bytes: { $ref: "#/components/schemas/count" }, wholeFiles: { type: "array", items: { $ref: "#/components/schemas/index" } } } } } } };
function validate180(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.metrics === void 0 && (missing0 = "metrics") || data.holds === void 0 && (missing0 = "holds"))
        return validate180.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "metrics" || key0 === "holds")) {
            return validate180.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.metrics !== void 0) {
            let data0 = data.metrics, _errs2 = errors;
            if (errors === _errs2)
              if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
                let _errs4 = errors;
                for (let key1 in data0)
                  if (!(key1 === "cpuLoad" || key1 === "memFree" || key1 === "encodeSpeedX" || key1 === "encodeOccupiedCostSec" || key1 === "takesBodyBytes" || key1 === "takesValues")) {
                    return validate180.errors = [{ instancePath: instancePath + "/metrics", schemaPath: "#/properties/metrics/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                    break;
                  }
                if (_errs4 === errors) {
                  if (data0.cpuLoad !== void 0) {
                    let data1 = data0.cpuLoad, _errs5 = errors;
                    if (!(typeof data1 == "number" && isFinite(data1)))
                      return validate180.errors = [{ instancePath: instancePath + "/metrics/cpuLoad", schemaPath: "#/properties/metrics/properties/cpuLoad/type", keyword: "type", params: { type: "number" } }], !1;
                    var valid1 = _errs5 === errors;
                  } else
                    var valid1 = !0;
                  if (valid1) {
                    if (data0.memFree !== void 0) {
                      let data2 = data0.memFree, _errs7 = errors;
                      if (!(typeof data2 == "number" && isFinite(data2)))
                        return validate180.errors = [{ instancePath: instancePath + "/metrics/memFree", schemaPath: "#/properties/metrics/properties/memFree/type", keyword: "type", params: { type: "number" } }], !1;
                      var valid1 = _errs7 === errors;
                    } else
                      var valid1 = !0;
                    if (valid1) {
                      if (data0.encodeSpeedX !== void 0) {
                        let data3 = data0.encodeSpeedX, _errs9 = errors;
                        if (!(typeof data3 == "number" && isFinite(data3)) && data3 !== null)
                          return validate180.errors = [{ instancePath: instancePath + "/metrics/encodeSpeedX", schemaPath: "#/properties/metrics/properties/encodeSpeedX/type", keyword: "type", params: { type: schema205.properties.metrics.properties.encodeSpeedX.type } }], !1;
                        var valid1 = _errs9 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data0.encodeOccupiedCostSec !== void 0) {
                          let data4 = data0.encodeOccupiedCostSec, _errs11 = errors;
                          if (!(typeof data4 == "number" && isFinite(data4)))
                            return validate180.errors = [{ instancePath: instancePath + "/metrics/encodeOccupiedCostSec", schemaPath: "#/properties/metrics/properties/encodeOccupiedCostSec/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid1 = _errs11 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1) {
                          if (data0.takesBodyBytes !== void 0) {
                            let data5 = data0.takesBodyBytes, _errs13 = errors;
                            if (!(typeof data5 == "number" && isFinite(data5)))
                              return validate180.errors = [{ instancePath: instancePath + "/metrics/takesBodyBytes", schemaPath: "#/properties/metrics/properties/takesBodyBytes/type", keyword: "type", params: { type: "number" } }], !1;
                            var valid1 = _errs13 === errors;
                          } else
                            var valid1 = !0;
                          if (valid1)
                            if (data0.takesValues !== void 0) {
                              let data6 = data0.takesValues, _errs15 = errors;
                              if (!(typeof data6 == "number" && isFinite(data6)))
                                return validate180.errors = [{ instancePath: instancePath + "/metrics/takesValues", schemaPath: "#/properties/metrics/properties/takesValues/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid1 = _errs15 === errors;
                            } else
                              var valid1 = !0;
                        }
                      }
                    }
                  }
                }
              } else
                return validate180.errors = [{ instancePath: instancePath + "/metrics", schemaPath: "#/properties/metrics/type", keyword: "type", params: { type: "object" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.holds !== void 0) {
              let data7 = data.holds, _errs17 = errors;
              if (errors === _errs17)
                if (Array.isArray(data7)) {
                  var valid2 = !0;
                  let len0 = data7.length;
                  for (let i0 = 0; i0 < len0; i0++) {
                    let data8 = data7[i0], _errs19 = errors;
                    if (errors === _errs19)
                      if (data8 && typeof data8 == "object" && !Array.isArray(data8)) {
                        let missing1;
                        if (data8.infoHash === void 0 && (missing1 = "infoHash") || data8.progress === void 0 && (missing1 = "progress") || data8.bytes === void 0 && (missing1 = "bytes"))
                          return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0, schemaPath: "#/properties/holds/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                        {
                          let _errs21 = errors;
                          for (let key2 in data8)
                            if (!(key2 === "infoHash" || key2 === "progress" || key2 === "bytes" || key2 === "wholeFiles")) {
                              return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0, schemaPath: "#/properties/holds/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                              break;
                            }
                          if (_errs21 === errors) {
                            if (data8.infoHash !== void 0) {
                              let data9 = data8.infoHash, _errs22 = errors;
                              if (errors === errors)
                                if (typeof data9 == "string") {
                                  if (func2(data9) > 256)
                                    return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/infoHash", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                                  if (func2(data9) < 1)
                                    return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/infoHash", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                                } else
                                  return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/infoHash", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
                              var valid3 = _errs22 === errors;
                            } else
                              var valid3 = !0;
                            if (valid3) {
                              if (data8.progress !== void 0) {
                                let data10 = data8.progress, _errs25 = errors;
                                if (!(typeof data10 == "number" && isFinite(data10)) && data10 !== null)
                                  return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/progress", schemaPath: "#/properties/holds/items/properties/progress/type", keyword: "type", params: { type: schema205.properties.holds.items.properties.progress.type } }], !1;
                                var valid3 = _errs25 === errors;
                              } else
                                var valid3 = !0;
                              if (valid3) {
                                if (data8.bytes !== void 0) {
                                  let data11 = data8.bytes, _errs27 = errors;
                                  if (errors === errors)
                                    if (typeof data11 == "number" && isFinite(data11)) {
                                      if (data11 < 0 || isNaN(data11))
                                        return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/bytes", schemaPath: "#/components/schemas/count/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                    } else
                                      return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/bytes", schemaPath: "#/components/schemas/count/type", keyword: "type", params: { type: "number" } }], !1;
                                  var valid3 = _errs27 === errors;
                                } else
                                  var valid3 = !0;
                                if (valid3)
                                  if (data8.wholeFiles !== void 0) {
                                    let data12 = data8.wholeFiles, _errs30 = errors;
                                    if (errors === _errs30)
                                      if (Array.isArray(data12)) {
                                        var valid6 = !0;
                                        let len1 = data12.length;
                                        for (let i1 = 0; i1 < len1; i1++) {
                                          let data13 = data12[i1], _errs32 = errors, _errs33 = errors;
                                          if (!(typeof data13 == "number" && !(data13 % 1) && !isNaN(data13) && isFinite(data13)))
                                            return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/wholeFiles/" + i1, schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
                                          if (errors === _errs33 && typeof data13 == "number" && isFinite(data13) && (data13 < 0 || isNaN(data13)))
                                            return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/wholeFiles/" + i1, schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                          var valid6 = _errs32 === errors;
                                          if (!valid6)
                                            break;
                                        }
                                      } else
                                        return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0 + "/wholeFiles", schemaPath: "#/properties/holds/items/properties/wholeFiles/type", keyword: "type", params: { type: "array" } }], !1;
                                    var valid3 = _errs30 === errors;
                                  } else
                                    var valid3 = !0;
                              }
                            }
                          }
                        }
                      } else
                        return validate180.errors = [{ instancePath: instancePath + "/holds/" + i0, schemaPath: "#/properties/holds/items/type", keyword: "type", params: { type: "object" } }], !1;
                    var valid2 = _errs19 === errors;
                    if (!valid2)
                      break;
                  }
                } else
                  return validate180.errors = [{ instancePath: instancePath + "/holds", schemaPath: "#/properties/holds/type", keyword: "type", params: { type: "array" } }], !1;
              var valid0 = _errs17 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate180.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate180.errors = vErrors, errors === 0;
}
function validate179(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate180(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate180.errors : vErrors.concat(validate180.errors), errors = vErrors.length), validate179.errors = vErrors, errors === 0;
}
var check38 = validate182;
var schema210 = { type: "object", description: "The address the proxy's router mapped to it.", additionalProperties: !1, required: ["externalIp", "externalPort", "protocol"], properties: { externalIp: { type: ["string", "null"], maxLength: 45, description: "The longest text of an IPv6 address (RFC 3493, INET6_ADDRSTRLEN less its end mark)." }, externalPort: { type: "integer", minimum: 1, maximum: 65535 }, protocol: { enum: ["TCP", "UDP"] } } };
function validate182(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.externalIp === void 0 && (missing0 = "externalIp") || data.externalPort === void 0 && (missing0 = "externalPort") || data.protocol === void 0 && (missing0 = "protocol"))
        return validate182.errors = [{ instancePath, schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "externalIp" || key0 === "externalPort" || key0 === "protocol")) {
            return validate182.errors = [{ instancePath, schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.externalIp !== void 0) {
            let data0 = data.externalIp, _errs3 = errors;
            if (typeof data0 != "string" && data0 !== null)
              return validate182.errors = [{ instancePath: instancePath + "/externalIp", schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/properties/externalIp/type", keyword: "type", params: { type: schema210.properties.externalIp.type } }], !1;
            if (errors === _errs3 && typeof data0 == "string" && func2(data0) > 45)
              return validate182.errors = [{ instancePath: instancePath + "/externalIp", schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/properties/externalIp/maxLength", keyword: "maxLength", params: { limit: 45 } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.externalPort !== void 0) {
              let data1 = data.externalPort, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate182.errors = [{ instancePath: instancePath + "/externalPort", schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/properties/externalPort/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number" && isFinite(data1)) {
                if (data1 > 65535 || isNaN(data1))
                  return validate182.errors = [{ instancePath: instancePath + "/externalPort", schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/properties/externalPort/maximum", keyword: "maximum", params: { comparison: "<=", limit: 65535 } }], !1;
                if (data1 < 1 || isNaN(data1))
                  return validate182.errors = [{ instancePath: instancePath + "/externalPort", schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/properties/externalPort/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
              }
              var valid1 = _errs5 === errors;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.protocol !== void 0) {
                let data2 = data.protocol, _errs7 = errors;
                if (!(data2 === "TCP" || data2 === "UDP"))
                  return validate182.errors = [{ instancePath: instancePath + "/protocol", schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/properties/protocol/enum", keyword: "enum", params: { allowedValues: schema210.properties.protocol.enum } }], !1;
                var valid1 = _errs7 === errors;
              } else
                var valid1 = !0;
          }
        }
      }
    } else
      return validate182.errors = [{ instancePath, schemaPath: "contract#/components/schemas/proxy.sync.values/properties/endpoint/type", keyword: "type", params: { type: "object" } }], !1;
  return validate182.errors = vErrors, errors === 0;
}
var check39 = validate183;
function validate185(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.offerId === void 0 && (missing0 = "offerId") || data.description === void 0 && (missing0 = "description") || data.candidates === void 0 && (missing0 = "candidates"))
        return validate185.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "offerId" || key0 === "description" || key0 === "candidates")) {
            return validate185.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.offerId !== void 0) {
            let data0 = data.offerId, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate185.errors = [{ instancePath: instancePath + "/offerId", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate185.errors = [{ instancePath: instancePath + "/offerId", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.description !== void 0) {
              let data1 = data.description, _errs5 = errors;
              if (errors === _errs5)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.type === void 0 && (missing1 = "type") || data1.sdp === void 0 && (missing1 = "sdp"))
                    return validate185.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs7 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "type" || key1 === "sdp")) {
                        return validate185.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs7 === errors) {
                      if (data1.type !== void 0) {
                        let _errs8 = errors;
                        if (data1.type !== "answer")
                          return validate185.errors = [{ instancePath: instancePath + "/description/type", schemaPath: "#/properties/description/properties/type/const", keyword: "const", params: { allowedValue: "answer" } }], !1;
                        var valid2 = _errs8 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2)
                        if (data1.sdp !== void 0) {
                          let data3 = data1.sdp, _errs9 = errors;
                          if (errors === errors)
                            if (typeof data3 == "string") {
                              if (func2(data3) > 4e3)
                                return validate185.errors = [{ instancePath: instancePath + "/description/sdp", schemaPath: "#/components/schemas/sdp/maxLength", keyword: "maxLength", params: { limit: 4e3 } }], !1;
                            } else
                              return validate185.errors = [{ instancePath: instancePath + "/description/sdp", schemaPath: "#/components/schemas/sdp/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                    }
                  }
                } else
                  return validate185.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.candidates !== void 0) {
                let _errs12 = errors;
                validate170(data.candidates, { instancePath: instancePath + "/candidates", parentData: data, parentDataProperty: "candidates", rootData }) || (vErrors = vErrors === null ? validate170.errors : vErrors.concat(validate170.errors), errors = vErrors.length);
                var valid0 = _errs12 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate185.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate185.errors = vErrors, errors === 0;
}
function validate184(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      if (Object.keys(data).length > 32)
        return validate184.errors = [{ instancePath, schemaPath: "#/maxProperties", keyword: "maxProperties", params: { limit: 32 } }], !1;
      for (let key0 in data) {
        let _errs1 = errors;
        if (errors === errors)
          if (typeof key0 == "string") {
            if (!pattern0.test(key0)) {
              let err0 = { instancePath, schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" }, propertyName: key0 };
              vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
            }
          } else {
            let err1 = { instancePath, schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" }, propertyName: key0 };
            vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
          }
        var valid0 = _errs1 === errors;
        if (!valid0) {
          let err2 = { instancePath, schemaPath: "#/propertyNames", keyword: "propertyNames", params: { propertyName: key0 } };
          return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate184.errors = vErrors, !1;
          break;
        }
      }
      if (valid0)
        for (let key1 in data) {
          let _errs5 = errors;
          validate185(data[key1], { instancePath: instancePath + "/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), parentData: data, parentDataProperty: key1, rootData }) || (vErrors = vErrors === null ? validate185.errors : vErrors.concat(validate185.errors), errors = vErrors.length);
          var valid2 = _errs5 === errors;
          if (!valid2)
            break;
        }
    } else
      return validate184.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate184.errors = vErrors, errors === 0;
}
function validate183(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate184(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate184.errors : vErrors.concat(validate184.errors), errors = vErrors.length), validate183.errors = vErrors, errors === 0;
}
var check40 = validate189;
function validate191(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors, valid0 = !1, _errs1 = errors;
  if (data !== null) {
    let err0 = { instancePath, schemaPath: "#/anyOf/0/type", keyword: "type", params: { type: "null" } };
    vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
  }
  var _valid0 = _errs1 === errors;
  if (valid0 = valid0 || _valid0, !valid0) {
    let _errs3 = errors;
    if (errors === _errs3)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.copy === void 0 && (missing0 = "copy") || data.transcode === void 0 && (missing0 = "transcode")) {
          let err1 = { instancePath, schemaPath: "#/anyOf/1/required", keyword: "required", params: { missingProperty: missing0 } };
          vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
        } else {
          let _errs5 = errors;
          for (let key0 in data)
            if (!(key0 === "copy" || key0 === "transcode")) {
              let err2 = { instancePath, schemaPath: "#/anyOf/1/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } };
              vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++;
              break;
            }
          if (_errs5 === errors) {
            if (data.copy !== void 0) {
              let data0 = data.copy, _errs6 = errors;
              if (errors === errors)
                if (Array.isArray(data0))
                  if (data0.length > 64) {
                    let err3 = { instancePath: instancePath + "/copy", schemaPath: "#/components/schemas/heights/maxItems", keyword: "maxItems", params: { limit: 64 } };
                    vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
                  } else {
                    var valid3 = !0;
                    let len0 = data0.length;
                    for (let i0 = 0; i0 < len0; i0++) {
                      let data1 = data0[i0], _errs9 = errors;
                      if (!(typeof data1 == "number" && isFinite(data1))) {
                        let err4 = { instancePath: instancePath + "/copy/" + i0, schemaPath: "#/components/schemas/heights/items/type", keyword: "type", params: { type: "number" } };
                        vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++;
                      }
                      var valid3 = _errs9 === errors;
                      if (!valid3)
                        break;
                    }
                  }
                else {
                  let err5 = { instancePath: instancePath + "/copy", schemaPath: "#/components/schemas/heights/type", keyword: "type", params: { type: "array" } };
                  vErrors === null ? vErrors = [err5] : vErrors.push(err5), errors++;
                }
              var valid1 = _errs6 === errors;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.transcode !== void 0) {
                let data2 = data.transcode, _errs11 = errors;
                if (errors === errors)
                  if (Array.isArray(data2))
                    if (data2.length > 64) {
                      let err6 = { instancePath: instancePath + "/transcode", schemaPath: "#/components/schemas/heights/maxItems", keyword: "maxItems", params: { limit: 64 } };
                      vErrors === null ? vErrors = [err6] : vErrors.push(err6), errors++;
                    } else {
                      var valid5 = !0;
                      let len1 = data2.length;
                      for (let i1 = 0; i1 < len1; i1++) {
                        let data3 = data2[i1], _errs14 = errors;
                        if (!(typeof data3 == "number" && isFinite(data3))) {
                          let err7 = { instancePath: instancePath + "/transcode/" + i1, schemaPath: "#/components/schemas/heights/items/type", keyword: "type", params: { type: "number" } };
                          vErrors === null ? vErrors = [err7] : vErrors.push(err7), errors++;
                        }
                        var valid5 = _errs14 === errors;
                        if (!valid5)
                          break;
                      }
                    }
                  else {
                    let err8 = { instancePath: instancePath + "/transcode", schemaPath: "#/components/schemas/heights/type", keyword: "type", params: { type: "array" } };
                    vErrors === null ? vErrors = [err8] : vErrors.push(err8), errors++;
                  }
                var valid1 = _errs11 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else {
        let err9 = { instancePath, schemaPath: "#/anyOf/1/type", keyword: "type", params: { type: "object" } };
        vErrors === null ? vErrors = [err9] : vErrors.push(err9), errors++;
      }
    var _valid0 = _errs3 === errors;
    valid0 = valid0 || _valid0;
  }
  if (valid0)
    errors = _errs0, vErrors !== null && (_errs0 ? vErrors.length = _errs0 : vErrors = null);
  else {
    let err10 = { instancePath, schemaPath: "#/anyOf", keyword: "anyOf", params: {} };
    return vErrors === null ? vErrors = [err10] : vErrors.push(err10), errors++, validate191.errors = vErrors, !1;
  }
  return validate191.errors = vErrors, errors === 0;
}
function validate190(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      if (Object.keys(data).length > 32)
        return validate190.errors = [{ instancePath, schemaPath: "#/maxProperties", keyword: "maxProperties", params: { limit: 32 } }], !1;
      for (let key0 in data) {
        let _errs1 = errors;
        if (errors === errors)
          if (typeof key0 == "string") {
            if (!pattern0.test(key0)) {
              let err0 = { instancePath, schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" }, propertyName: key0 };
              vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
            }
          } else {
            let err1 = { instancePath, schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" }, propertyName: key0 };
            vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
          }
        var valid0 = _errs1 === errors;
        if (!valid0) {
          let err2 = { instancePath, schemaPath: "#/propertyNames", keyword: "propertyNames", params: { propertyName: key0 } };
          return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate190.errors = vErrors, !1;
          break;
        }
      }
      if (valid0)
        for (let key1 in data) {
          let _errs5 = errors;
          validate191(data[key1], { instancePath: instancePath + "/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), parentData: data, parentDataProperty: key1, rootData }) || (vErrors = vErrors === null ? validate191.errors : vErrors.concat(validate191.errors), errors = vErrors.length);
          var valid2 = _errs5 === errors;
          if (!valid2)
            break;
        }
    } else
      return validate190.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate190.errors = vErrors, errors === 0;
}
function validate189(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate190(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate190.errors : vErrors.concat(validate190.errors), errors = vErrors.length), validate189.errors = vErrors, errors === 0;
}
var check41 = validate194;
function validate195(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors, valid0 = !1, _errs1 = errors;
  if (errors === _errs1)
    if (data && typeof data == "object" && !Array.isArray(data))
      for (let key0 in data) {
        let err0 = { instancePath, schemaPath: "#/anyOf/0/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } };
        vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
        break;
      }
    else {
      let err1 = { instancePath, schemaPath: "#/anyOf/0/type", keyword: "type", params: { type: "object" } };
      vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
    }
  var _valid0 = _errs1 === errors;
  if (valid0 = valid0 || _valid0, !valid0) {
    let _errs4 = errors;
    validate169(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate169.errors : vErrors.concat(validate169.errors), errors = vErrors.length);
    var _valid0 = _errs4 === errors;
    valid0 = valid0 || _valid0;
  }
  if (valid0)
    errors = _errs0, vErrors !== null && (_errs0 ? vErrors.length = _errs0 : vErrors = null);
  else {
    let err2 = { instancePath, schemaPath: "#/anyOf", keyword: "anyOf", params: {} };
    return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate195.errors = vErrors, !1;
  }
  return validate195.errors = vErrors, errors === 0;
}
function validate194(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate195(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate195.errors : vErrors.concat(validate195.errors), errors = vErrors.length), validate194.errors = vErrors, errors === 0;
}
var check42 = validate198;
function validate199(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.offerId === void 0 && (missing0 = "offerId") || data.description === void 0 && (missing0 = "description") || data.candidates === void 0 && (missing0 = "candidates"))
        return validate199.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "offerId" || key0 === "description" || key0 === "candidates")) {
            return validate199.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.offerId !== void 0) {
            let data0 = data.offerId, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate199.errors = [{ instancePath: instancePath + "/offerId", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate199.errors = [{ instancePath: instancePath + "/offerId", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.description !== void 0) {
              let data1 = data.description, _errs5 = errors;
              if (errors === _errs5)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.type === void 0 && (missing1 = "type") || data1.sdp === void 0 && (missing1 = "sdp"))
                    return validate199.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs7 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "type" || key1 === "sdp")) {
                        return validate199.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs7 === errors) {
                      if (data1.type !== void 0) {
                        let _errs8 = errors;
                        if (data1.type !== "answer")
                          return validate199.errors = [{ instancePath: instancePath + "/description/type", schemaPath: "#/properties/description/properties/type/const", keyword: "const", params: { allowedValue: "answer" } }], !1;
                        var valid2 = _errs8 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2)
                        if (data1.sdp !== void 0) {
                          let data3 = data1.sdp, _errs9 = errors;
                          if (errors === errors)
                            if (typeof data3 == "string") {
                              if (func2(data3) > 4e3)
                                return validate199.errors = [{ instancePath: instancePath + "/description/sdp", schemaPath: "#/components/schemas/sdp/maxLength", keyword: "maxLength", params: { limit: 4e3 } }], !1;
                            } else
                              return validate199.errors = [{ instancePath: instancePath + "/description/sdp", schemaPath: "#/components/schemas/sdp/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                    }
                  }
                } else
                  return validate199.errors = [{ instancePath: instancePath + "/description", schemaPath: "#/properties/description/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.candidates !== void 0) {
                let _errs12 = errors;
                validate170(data.candidates, { instancePath: instancePath + "/candidates", parentData: data, parentDataProperty: "candidates", rootData }) || (vErrors = vErrors === null ? validate170.errors : vErrors.concat(validate170.errors), errors = vErrors.length);
                var valid0 = _errs12 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate199.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate199.errors = vErrors, errors === 0;
}
function validate198(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate199(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate199.errors : vErrors.concat(validate199.errors), errors = vErrors.length), validate198.errors = vErrors, errors === 0;
}
var check43 = validate202;
function validate202(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return typeof data != "boolean" ? (validate202.errors = [{ instancePath, schemaPath: "contract#/components/schemas/signalling.sync.values/properties/proxyConnected/type", keyword: "type", params: { type: "boolean" } }], !1) : (validate202.errors = vErrors, errors === 0);
}
var check44 = validate203;
function validate204(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data))
      for (let key0 in data) {
        let data0 = data[key0], _errs2 = errors;
        if (errors === _errs2)
          if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
            let missing0;
            if (data0.path === void 0 && (missing0 = "path") || data0.length === void 0 && (missing0 = "length") || data0.name === void 0 && (missing0 = "name"))
              return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/additionalProperties/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
            {
              let _errs4 = errors;
              for (let key1 in data0)
                if (!(key1 === "path" || key1 === "length" || key1 === "name")) {
                  return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/additionalProperties/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                  break;
                }
              if (_errs4 === errors) {
                if (data0.path !== void 0) {
                  let _errs5 = errors;
                  if (typeof data0.path != "string")
                    return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1") + "/path", schemaPath: "#/additionalProperties/properties/path/type", keyword: "type", params: { type: "string" } }], !1;
                  var valid1 = _errs5 === errors;
                } else
                  var valid1 = !0;
                if (valid1) {
                  if (data0.length !== void 0) {
                    let data2 = data0.length, _errs7 = errors, _errs8 = errors;
                    if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2) && isFinite(data2)))
                      return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1") + "/length", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                    if (errors === _errs8 && typeof data2 == "number" && isFinite(data2)) {
                      if (data2 > 9007199254740991 || isNaN(data2))
                        return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1") + "/length", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                      if (data2 < 0 || isNaN(data2))
                        return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1") + "/length", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                    }
                    var valid1 = _errs7 === errors;
                  } else
                    var valid1 = !0;
                  if (valid1)
                    if (data0.name !== void 0) {
                      let _errs10 = errors;
                      if (typeof data0.name != "string")
                        return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1") + "/name", schemaPath: "#/additionalProperties/properties/name/type", keyword: "type", params: { type: "string" } }], !1;
                      var valid1 = _errs10 === errors;
                    } else
                      var valid1 = !0;
                }
              }
            }
          } else
            return validate204.errors = [{ instancePath: instancePath + "/" + key0.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/additionalProperties/type", keyword: "type", params: { type: "object" } }], !1;
        var valid0 = _errs2 === errors;
        if (!valid0)
          break;
      }
    else
      return validate204.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate204.errors = vErrors, errors === 0;
}
function validate203(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate204(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate204.errors : vErrors.concat(validate204.errors), errors = vErrors.length), validate203.errors = vErrors, errors === 0;
}
var check45 = validate206;
function validate206(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  if (!(typeof data == "number" && !(data % 1) && !isNaN(data) && isFinite(data)))
    return validate206.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.sync.values/properties/wholeFileBytes/type", keyword: "type", params: { type: "integer" } }], !1;
  if (errors === _errs0 && typeof data == "number" && isFinite(data)) {
    if (data > 9007199254740991 || isNaN(data))
      return validate206.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.sync.values/properties/wholeFileBytes/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
    if (data < 0 || isNaN(data))
      return validate206.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.sync.values/properties/wholeFileBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
  }
  return validate206.errors = vErrors, errors === 0;
}
var check46 = validate207;
function validate207(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  if (!(typeof data == "number" && !(data % 1) && !isNaN(data) && isFinite(data)))
    return validate207.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.sync.values/properties/spilledBytes/type", keyword: "type", params: { type: "integer" } }], !1;
  if (errors === _errs0 && typeof data == "number" && isFinite(data)) {
    if (data > 9007199254740991 || isNaN(data))
      return validate207.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.sync.values/properties/spilledBytes/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
    if (data < 0 || isNaN(data))
      return validate207.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.sync.values/properties/spilledBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
  }
  return validate207.errors = vErrors, errors === 0;
}
var check47 = validate208;
function validate209(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.held === void 0 && (missing0 = "held") || data.wanted === void 0 && (missing0 = "wanted"))
        return validate209.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "held" || key0 === "wanted")) {
            return validate209.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.held !== void 0) {
            let data0 = data.held, _errs2 = errors, _errs3 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0)))
              return validate209.errors = [{ instancePath: instancePath + "/held", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs3 && typeof data0 == "number" && isFinite(data0)) {
              if (data0 > 9007199254740991 || isNaN(data0))
                return validate209.errors = [{ instancePath: instancePath + "/held", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
              if (data0 < 0 || isNaN(data0))
                return validate209.errors = [{ instancePath: instancePath + "/held", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
            }
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.wanted !== void 0) {
              let data1 = data.wanted, _errs5 = errors, _errs6 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate209.errors = [{ instancePath: instancePath + "/wanted", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs6 && typeof data1 == "number" && isFinite(data1)) {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate209.errors = [{ instancePath: instancePath + "/wanted", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate209.errors = [{ instancePath: instancePath + "/wanted", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate209.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate209.errors = vErrors, errors === 0;
}
function validate208(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate209(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate209.errors : vErrors.concat(validate209.errors), errors = vErrors.length), validate208.errors = vErrors, errors === 0;
}
var EVENTS = { __proto__: null, "link.ping": check0, "link.probe": check1, "link.echo": check2, "link.report": check3, "link.tunnel-unseen": check4, "link.sample": check5, "identity.challenge": check6, "identity.proof": check7, "http.request": check8, "http.response": check9, "http.cancel": check10, "viewer.sync": check11, "viewing.sync": check12, "material.sync": check13, "server.sync": check14, "proxy.sync": check15, "connecting.sync": check16, "signalling.sync": check17 }, FACTS = { __proto__: null, "viewer.sync": { __proto__: null, file: check18, seek: check19, paused: check20, picture: check21, subtitles: check22, soundtrack: check23, report: check24 }, "viewing.sync": { __proto__: null, viewing: check25, seekAnswer: check26, advice: check27, sessions: check28, material: check29 }, "material.sync": { __proto__: null, state: check30, track: check31, "cues/": check32, "chapters/": check33 }, "server.sync": { __proto__: null, leaving: check34, offers: check35, questions: check36 }, "proxy.sync": { __proto__: null, state: check37, endpoint: check38, answers: check39, verdicts: check40 }, "connecting.sync": { __proto__: null, offer: check41 }, "signalling.sync": { __proto__: null, answer: check42, proxyConnected: check43 }, "thread.sync": { __proto__: null, wholeFiles: check44, wholeFileBytes: check45, spilledBytes: check46, memoryClaim: check47 } };
function firstError(check, value) {
  if (check(value)) return null;
  let { instancePath, keyword, params } = check.errors[0], field = params.missingProperty ?? params.additionalProperty;
  return {
    path: field === void 0 ? instancePath : instancePath + "/" + field.replaceAll("~", "~0").replaceAll("/", "~1"),
    keyword
  };
}
function validateEvent(name, event) {
  let check = EVENTS[name];
  return check ? firstError(check, event) : { path: "/type", keyword: "enum" };
}
function validateFact(type, fact, value) {
  let check = FACTS[type]?.[fact];
  return check ? firstError(check, value) : { path: "", keyword: "additionalProperties" };
}
export {
  validateEvent,
  validateFact
};
