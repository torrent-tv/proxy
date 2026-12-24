// Generated from asyncapi.json (AsyncAPI 3.1.0) by scripts/build-contract-validators.mjs. Do not edit.
// Holds code of Ajv 8.20.0, Copyright (c) 2015-2021 Evgeny Poberezkin, MIT license.

// contract/asyncapi.json
var check0 = validate10;
var pattern0 = new RegExp("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", "u"), pattern1 = new RegExp("^/(viewers|proxies|servers)/([A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2})+$", "u");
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
                      return validate13.errors = [{ instancePath: instancePath + "/source", schemaPath: "#/properties/source/pattern", keyword: "pattern", params: { pattern: "^/(viewers|proxies|servers)/([A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2})+$" } }], !1;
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
var func2 = (text) => [...text].length;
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
          if (data.type !== "courses.webauth.identity.challenge")
            return validate39.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.identity.challenge" } }], !1;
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
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.nonce === void 0 && (missing0 = "nonce"))
                      return validate39.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.challenge/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (key0 !== "nonce") {
                          return validate39.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.challenge/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors && data3.nonce !== void 0) {
                        let data4 = data3.nonce;
                        if (errors === errors)
                          if (typeof data4 == "string") {
                            if (func2(data4) < 1)
                              return validate39.errors = [{ instancePath: instancePath + "/data/nonce", schemaPath: "#/components/schemas/identity.challenge/properties/nonce/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                          } else
                            return validate39.errors = [{ instancePath: instancePath + "/data/nonce", schemaPath: "#/components/schemas/identity.challenge/properties/nonce/type", keyword: "type", params: { type: "string" } }], !1;
                      }
                    }
                  } else
                    return validate39.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.challenge/type", keyword: "type", params: { type: "object" } }], !1;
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
var check6 = validate42;
function validate43(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate43.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.identity.proof")
            return validate43.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.identity.proof" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate43.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  let missing1;
                  if (data2.publicKey === void 0 && (missing1 = "publicKey") || data2.signature === void 0 && (missing1 = "signature"))
                    return validate43.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.proof/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs7 = errors;
                    for (let key0 in data2)
                      if (!(key0 === "publicKey" || key0 === "signature")) {
                        return validate43.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.proof/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                        break;
                      }
                    if (_errs7 === errors) {
                      if (data2.publicKey !== void 0) {
                        let data3 = data2.publicKey, _errs8 = errors;
                        if (errors === _errs8)
                          if (typeof data3 == "string") {
                            if (func2(data3) < 1)
                              return validate43.errors = [{ instancePath: instancePath + "/data/publicKey", schemaPath: "#/components/schemas/identity.proof/properties/publicKey/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                          } else
                            return validate43.errors = [{ instancePath: instancePath + "/data/publicKey", schemaPath: "#/components/schemas/identity.proof/properties/publicKey/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid3 = _errs8 === errors;
                      } else
                        var valid3 = !0;
                      if (valid3)
                        if (data2.signature !== void 0) {
                          let data4 = data2.signature, _errs10 = errors;
                          if (errors === _errs10)
                            if (typeof data4 == "string") {
                              if (func2(data4) < 1)
                                return validate43.errors = [{ instancePath: instancePath + "/data/signature", schemaPath: "#/components/schemas/identity.proof/properties/signature/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                            } else
                              return validate43.errors = [{ instancePath: instancePath + "/data/signature", schemaPath: "#/components/schemas/identity.proof/properties/signature/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs10 === errors;
                        } else
                          var valid3 = !0;
                    }
                  }
                } else
                  return validate43.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/identity.proof/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate43.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate43.errors = vErrors, errors === 0;
}
function validate42(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate43(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate43.errors : vErrors.concat(validate43.errors), errors = vErrors.length), validate42.errors = vErrors, errors === 0;
}
var check7 = validate46;
var schema48 = { type: "object", additionalProperties: !1, required: ["method", "path", "query", "headers", "bodyBytes"], properties: { method: { enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] }, path: { type: "string" }, query: { type: "string", description: "Without the question mark; may be empty." }, headers: { $ref: "#/components/schemas/headers" }, bodyBytes: { type: "integer", minimum: 0 } } };
function validate49(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.method === void 0 && (missing0 = "method") || data.path === void 0 && (missing0 = "path") || data.query === void 0 && (missing0 = "query") || data.headers === void 0 && (missing0 = "headers") || data.bodyBytes === void 0 && (missing0 = "bodyBytes"))
        return validate49.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "method" || key0 === "path" || key0 === "query" || key0 === "headers" || key0 === "bodyBytes")) {
            return validate49.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.method !== void 0) {
            let data0 = data.method, _errs2 = errors;
            if (!(data0 === "GET" || data0 === "HEAD" || data0 === "POST" || data0 === "PUT" || data0 === "PATCH" || data0 === "DELETE"))
              return validate49.errors = [{ instancePath: instancePath + "/method", schemaPath: "#/properties/method/enum", keyword: "enum", params: { allowedValues: schema48.properties.method.enum } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.path !== void 0) {
              let _errs3 = errors;
              if (typeof data.path != "string")
                return validate49.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.query !== void 0) {
                let _errs5 = errors;
                if (typeof data.query != "string")
                  return validate49.errors = [{ instancePath: instancePath + "/query", schemaPath: "#/properties/query/type", keyword: "type", params: { type: "string" } }], !1;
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
                          return validate49.errors = [{ instancePath: instancePath + "/headers/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/headers/additionalProperties/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs11 === errors;
                        if (!valid2)
                          break;
                      }
                    else
                      return validate49.errors = [{ instancePath: instancePath + "/headers", schemaPath: "#/components/schemas/headers/type", keyword: "type", params: { type: "object" } }], !1;
                  var valid0 = _errs7 === errors;
                } else
                  var valid0 = !0;
                if (valid0)
                  if (data.bodyBytes !== void 0) {
                    let data5 = data.bodyBytes, _errs13 = errors;
                    if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5) && isFinite(data5)))
                      return validate49.errors = [{ instancePath: instancePath + "/bodyBytes", schemaPath: "#/properties/bodyBytes/type", keyword: "type", params: { type: "integer" } }], !1;
                    if (errors === _errs13 && typeof data5 == "number" && isFinite(data5) && (data5 < 0 || isNaN(data5)))
                      return validate49.errors = [{ instancePath: instancePath + "/bodyBytes", schemaPath: "#/properties/bodyBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                    var valid0 = _errs13 === errors;
                  } else
                    var valid0 = !0;
              }
            }
          }
        }
      }
    } else
      return validate49.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate49.errors = vErrors, errors === 0;
}
function validate47(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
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
            return validate47.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.http.request" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate47.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate47.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate49(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate49.errors : vErrors.concat(validate49.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate47.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate47.errors = vErrors, errors === 0;
}
function validate46(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate47(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate47.errors : vErrors.concat(validate47.errors), errors = vErrors.length), validate46.errors = vErrors, errors === 0;
}
var check8 = validate52;
function validate55(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.status === void 0 && (missing0 = "status") || data.headers === void 0 && (missing0 = "headers"))
        return validate55.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "status" || key0 === "headers")) {
            return validate55.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.status !== void 0) {
            let data0 = data.status, _errs2 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0) && isFinite(data0)))
              return validate55.errors = [{ instancePath: instancePath + "/status", schemaPath: "#/properties/status/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs2 && typeof data0 == "number" && isFinite(data0)) {
              if (data0 > 599 || isNaN(data0))
                return validate55.errors = [{ instancePath: instancePath + "/status", schemaPath: "#/properties/status/maximum", keyword: "maximum", params: { comparison: "<=", limit: 599 } }], !1;
              if (data0 < 200 || isNaN(data0))
                return validate55.errors = [{ instancePath: instancePath + "/status", schemaPath: "#/properties/status/minimum", keyword: "minimum", params: { comparison: ">=", limit: 200 } }], !1;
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
                      return validate55.errors = [{ instancePath: instancePath + "/headers/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/headers/additionalProperties/type", keyword: "type", params: { type: "string" } }], !1;
                    var valid2 = _errs8 === errors;
                    if (!valid2)
                      break;
                  }
                else
                  return validate55.errors = [{ instancePath: instancePath + "/headers", schemaPath: "#/components/schemas/headers/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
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
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate53.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.http.response")
            return validate53.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.http.response" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate53.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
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
          if (data.type !== "courses.webauth.http.cancel")
            return validate59.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.http.cancel" } }], !1;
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
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  let _errs7 = errors;
                  for (let key0 in data2)
                    if (key0 !== "reason") {
                      return validate59.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/http.cancel/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  if (_errs7 === errors && data2.reason !== void 0 && typeof data2.reason != "string")
                    return validate59.errors = [{ instancePath: instancePath + "/data/reason", schemaPath: "#/components/schemas/http.cancel/properties/reason/type", keyword: "type", params: { type: "string" } }], !1;
                } else
                  return validate59.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/http.cancel/type", keyword: "type", params: { type: "object" } }], !1;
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
var check10 = validate62;
var schema59 = { type: "array", description: "The message of TinyBase's synchronizer: request id, message, body.", minItems: 3, items: [{ type: ["string", "null"] }, { type: "integer" }, !0], additionalItems: !1 };
function validate63(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate63.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.viewer.sync")
            return validate63.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.viewer.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate63.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate63.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate63.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema59.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate63.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate63.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate63.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate63.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate63.errors = vErrors, errors === 0;
}
function validate62(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate63(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate63.errors : vErrors.concat(validate63.errors), errors = vErrors.length), validate62.errors = vErrors, errors === 0;
}
var check11 = validate66;
function validate67(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate67.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.viewing.sync")
            return validate67.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.viewing.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate67.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate67.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate67.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema59.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate67.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate67.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate67.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate67.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate67.errors = vErrors, errors === 0;
}
function validate66(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate67(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate67.errors : vErrors.concat(validate67.errors), errors = vErrors.length), validate66.errors = vErrors, errors === 0;
}
var check12 = validate70;
function validate71(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate71.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.material.sync")
            return validate71.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.material.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate71.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate71.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate71.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema59.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4) && isFinite(data4)))
                        return validate71.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate71.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate71.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate71.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate71.errors = vErrors, errors === 0;
}
function validate70(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate71(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate71.errors : vErrors.concat(validate71.errors), errors = vErrors.length), validate70.errors = vErrors, errors === 0;
}
var check13 = validate74;
function validate75(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex"))
        return validate75.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex")) {
            return validate75.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let data0 = data.sourceKey, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (func2(data0) > 256)
                  return validate75.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                if (func2(data0) < 1)
                  return validate75.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
              } else
                return validate75.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs5 = errors, _errs6 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate75.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs6 && typeof data1 == "number" && isFinite(data1) && (data1 < 0 || isNaN(data1)))
                return validate75.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate75.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate75.errors = vErrors, errors === 0;
}
function validate74(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate75(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate75.errors : vErrors.concat(validate75.errors), errors = vErrors.length), validate74.errors = vErrors, errors === 0;
}
var check14 = validate77;
function validate78(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.positionSeconds === void 0 && (missing0 = "positionSeconds"))
        return validate78.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "positionSeconds")) {
            return validate78.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate78.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate78.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.positionSeconds !== void 0) {
              let data1 = data.positionSeconds, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate78.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate78.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate78.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate78.errors = vErrors, errors === 0;
}
function validate77(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate78(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate78.errors : vErrors.concat(validate78.errors), errors = vErrors.length), validate77.errors = vErrors, errors === 0;
}
var check15 = validate80;
function validate80(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return typeof data != "boolean" ? (validate80.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewer.sync.values/properties/paused/type", keyword: "type", params: { type: "boolean" } }], !1) : (validate80.errors = vErrors, errors === 0);
}
var check16 = validate81;
function validate82(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.seekId === void 0 && (missing0 = "seekId") || data.positionSeconds === void 0 && (missing0 = "positionSeconds"))
        return validate82.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "seekId" || key0 === "positionSeconds")) {
            return validate82.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.seekId !== void 0) {
            let data0 = data.seekId, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate82.errors = [{ instancePath: instancePath + "/seekId", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate82.errors = [{ instancePath: instancePath + "/seekId", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.positionSeconds !== void 0) {
              let data1 = data.positionSeconds, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate82.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate82.errors = [{ instancePath: instancePath + "/positionSeconds", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate82.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate82.errors = vErrors, errors === 0;
}
function validate81(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate82(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate82.errors : vErrors.concat(validate82.errors), errors = vErrors.length), validate81.errors = vErrors, errors === 0;
}
var check17 = validate84;
function validate84(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (typeof data == "string") {
      if (!pattern0.test(data))
        return validate84.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/viewing/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
    } else
      return validate84.errors = [{ instancePath, schemaPath: "contract#/components/schemas/viewing.sync.values/properties/viewing/type", keyword: "type", params: { type: "string" } }], !1;
  return validate84.errors = vErrors, errors === 0;
}
var check18 = validate85;
function validate86(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.adopted === void 0 && (missing0 = "adopted"))
        return validate86.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "adopted" || key0 === "reason")) {
            return validate86.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let data0 = data.id, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate86.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate86.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.adopted !== void 0) {
              let _errs5 = errors;
              if (typeof data.adopted != "boolean")
                return validate86.errors = [{ instancePath: instancePath + "/adopted", schemaPath: "#/properties/adopted/type", keyword: "type", params: { type: "boolean" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.reason !== void 0) {
                let data2 = data.reason, _errs7 = errors;
                if (errors === errors)
                  if (typeof data2 == "string") {
                    if (func2(data2) > 256)
                      return validate86.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                    if (func2(data2) < 1)
                      return validate86.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                  } else
                    return validate86.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate86.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate86.errors = vErrors, errors === 0;
}
function validate85(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate86(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate86.errors : vErrors.concat(validate86.errors), errors = vErrors.length), validate85.errors = vErrors, errors === 0;
}
var check19 = validate88;
var pattern9 = new RegExp("^(0|[1-9][0-9]*)$", "u");
function validate89(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.tracks === void 0 && (missing0 = "tracks"))
        return validate89.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "chapters" || key0 === "tracks")) {
            return validate89.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.chapters !== void 0) {
            let data0 = data.chapters, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate89.errors = [{ instancePath: instancePath + "/chapters", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate89.errors = [{ instancePath: instancePath + "/chapters", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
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
                    if (!pattern9.test(key1)) {
                      return validate89.errors = [{ instancePath: instancePath + "/tracks", schemaPath: "#/properties/tracks/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                      break;
                    }
                  if (_errs7 === errors) {
                    var valid2 = !0;
                    for (let key2 in data1)
                      if (pattern9.test(key2)) {
                        let data2 = data1[key2], _errs8 = errors;
                        if (errors === errors)
                          if (typeof data2 == "string") {
                            if (!pattern0.test(data2))
                              return validate89.errors = [{ instancePath: instancePath + "/tracks/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
                          } else
                            return validate89.errors = [{ instancePath: instancePath + "/tracks/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"), schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs8 === errors;
                        if (!valid2)
                          break;
                      }
                  }
                } else
                  return validate89.errors = [{ instancePath: instancePath + "/tracks", schemaPath: "#/properties/tracks/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate89.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate89.errors = vErrors, errors === 0;
}
function validate88(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate89(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors), errors = vErrors.length), validate88.errors = vErrors, errors === 0;
}
var check20 = validate91;
function validate92(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.language === void 0 && (missing0 = "language") || data.clusters === void 0 && (missing0 = "clusters") || data.cut === void 0 && (missing0 = "cut"))
        return validate92.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "language" || key0 === "clusters" || key0 === "cut")) {
            return validate92.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.language !== void 0) {
            let data0 = data.language, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (func2(data0) > 256)
                  return validate92.errors = [{ instancePath: instancePath + "/language", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
                if (func2(data0) < 1)
                  return validate92.errors = [{ instancePath: instancePath + "/language", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
              } else
                return validate92.errors = [{ instancePath: instancePath + "/language", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.clusters !== void 0) {
              let data1 = data.clusters, _errs5 = errors, _errs6 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1) && isFinite(data1)))
                return validate92.errors = [{ instancePath: instancePath + "/clusters", schemaPath: "#/components/schemas/index/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs6 && typeof data1 == "number" && isFinite(data1) && (data1 < 0 || isNaN(data1)))
                return validate92.errors = [{ instancePath: instancePath + "/clusters", schemaPath: "#/components/schemas/index/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.cut !== void 0) {
                let _errs8 = errors;
                if (typeof data.cut != "boolean")
                  return validate92.errors = [{ instancePath: instancePath + "/cut", schemaPath: "#/properties/cut/type", keyword: "type", params: { type: "boolean" } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate92.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate92.errors = vErrors, errors === 0;
}
function validate91(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate92(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate92.errors : vErrors.concat(validate92.errors), errors = vErrors.length), validate91.errors = vErrors, errors === 0;
}
var check21 = validate94;
function validate96(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.start === void 0 && (missing0 = "start") || data.end === void 0 && (missing0 = "end") || data.text === void 0 && (missing0 = "text"))
        return validate96.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "start" || key0 === "end" || key0 === "text")) {
            return validate96.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.start !== void 0) {
            let data0 = data.start, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "number" && isFinite(data0)) {
                if (data0 < 0 || isNaN(data0))
                  return validate96.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              } else
                return validate96.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.end !== void 0) {
              let data1 = data.end, _errs5 = errors;
              if (errors === errors)
                if (typeof data1 == "number" && isFinite(data1)) {
                  if (data1 < 0 || isNaN(data1))
                    return validate96.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/components/schemas/position/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                } else
                  return validate96.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/components/schemas/position/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.text !== void 0) {
                let data2 = data.text, _errs8 = errors;
                if (errors === _errs8)
                  if (typeof data2 == "string") {
                    if (func2(data2) > 8192)
                      return validate96.errors = [{ instancePath: instancePath + "/text", schemaPath: "#/properties/text/maxLength", keyword: "maxLength", params: { limit: 8192 } }], !1;
                  } else
                    return validate96.errors = [{ instancePath: instancePath + "/text", schemaPath: "#/properties/text/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    } else
      return validate96.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate96.errors = vErrors, errors === 0;
}
function validate95(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.cue === void 0 && (missing0 = "cue"))
        return validate95.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "cue") {
            return validate95.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.cue !== void 0) {
          let data0 = data.cue, _errs3 = errors, valid1 = !1, passing0 = null, _errs4 = errors;
          validate96(data0, { instancePath: instancePath + "/cue", parentData: data, parentDataProperty: "cue", rootData }) || (vErrors = vErrors === null ? validate96.errors : vErrors.concat(validate96.errors), errors = vErrors.length);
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
            return vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++, validate95.errors = vErrors, !1;
          }
        }
      }
    } else
      return validate95.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate95.errors = vErrors, errors === 0;
}
function validate94(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate95(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate95.errors : vErrors.concat(validate95.errors), errors = vErrors.length), validate94.errors = vErrors, errors === 0;
}
var EVENTS = { __proto__: null, "link.ping": check0, "link.probe": check1, "link.echo": check2, "link.report": check3, "link.tunnel-unseen": check4, "identity.challenge": check5, "identity.proof": check6, "http.request": check7, "http.response": check8, "http.cancel": check9, "viewer.sync": check10, "viewing.sync": check11, "material.sync": check12 }, FACTS = { __proto__: null, "viewer.sync": { __proto__: null, file: check13, seek: check14, paused: check15, report: check16 }, "viewing.sync": { __proto__: null, viewing: check17, seekAnswer: check18, material: check19 }, "material.sync": { __proto__: null, track: check20, "cues/": check21 } };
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
