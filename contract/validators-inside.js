// Generated from asyncapi.json (AsyncAPI 3.1.0) by scripts/build-contract-validators.mjs. Do not edit.
// Holds code of Ajv 8.20.0, Copyright (c) 2015-2021 Evgeny Poberezkin, MIT license.

// contract/asyncapi.json
var check0 = validate10;
var schema18 = { type: "object", additionalProperties: !1, required: ["sourceKey", "sourceType", "source"], properties: { sourceKey: { type: "string" }, sourceType: { enum: ["magnet", "torrent"] }, source: { type: "string", description: "The magnet link, or the bytes of the .torrent file in base64." }, trace: { type: "boolean" }, actualContexts: { type: "array", items: { type: "object" }, description: "Contexts of a trace: checked by actual-trace.js." }, traceSource: { type: "string" }, openingLink: { type: "string" }, openingContext: { type: "object", description: "Checked by actual-trace.js." } } };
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
          if (data.type !== "courses.webauth.thread.add-source")
            return validate12.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.add-source" } }], !1;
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
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.sourceKey === void 0 && (missing0 = "sourceKey") || data3.sourceType === void 0 && (missing0 = "sourceType") || data3.source === void 0 && (missing0 = "source"))
                      return validate12.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.add-source/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "sourceKey" || key0 === "sourceType" || key0 === "source" || key0 === "trace" || key0 === "actualContexts" || key0 === "traceSource" || key0 === "openingLink" || key0 === "openingContext")) {
                          return validate12.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.add-source/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.sourceKey !== void 0) {
                          let _errs8 = errors;
                          if (typeof data3.sourceKey != "string")
                            return validate12.errors = [{ instancePath: instancePath + "/data/sourceKey", schemaPath: "#/components/schemas/thread.add-source/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3) {
                          if (data3.sourceType !== void 0) {
                            let data5 = data3.sourceType, _errs10 = errors;
                            if (!(data5 === "magnet" || data5 === "torrent"))
                              return validate12.errors = [{ instancePath: instancePath + "/data/sourceType", schemaPath: "#/components/schemas/thread.add-source/properties/sourceType/enum", keyword: "enum", params: { allowedValues: schema18.properties.sourceType.enum } }], !1;
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                          if (valid3) {
                            if (data3.source !== void 0) {
                              let _errs11 = errors;
                              if (typeof data3.source != "string")
                                return validate12.errors = [{ instancePath: instancePath + "/data/source", schemaPath: "#/components/schemas/thread.add-source/properties/source/type", keyword: "type", params: { type: "string" } }], !1;
                              var valid3 = _errs11 === errors;
                            } else
                              var valid3 = !0;
                            if (valid3) {
                              if (data3.trace !== void 0) {
                                let _errs13 = errors;
                                if (typeof data3.trace != "boolean")
                                  return validate12.errors = [{ instancePath: instancePath + "/data/trace", schemaPath: "#/components/schemas/thread.add-source/properties/trace/type", keyword: "type", params: { type: "boolean" } }], !1;
                                var valid3 = _errs13 === errors;
                              } else
                                var valid3 = !0;
                              if (valid3) {
                                if (data3.actualContexts !== void 0) {
                                  let data8 = data3.actualContexts, _errs15 = errors;
                                  if (errors === _errs15)
                                    if (Array.isArray(data8)) {
                                      var valid4 = !0;
                                      let len0 = data8.length;
                                      for (let i0 = 0; i0 < len0; i0++) {
                                        let data9 = data8[i0], _errs17 = errors;
                                        if (!(data9 && typeof data9 == "object" && !Array.isArray(data9)))
                                          return validate12.errors = [{ instancePath: instancePath + "/data/actualContexts/" + i0, schemaPath: "#/components/schemas/thread.add-source/properties/actualContexts/items/type", keyword: "type", params: { type: "object" } }], !1;
                                        var valid4 = _errs17 === errors;
                                        if (!valid4)
                                          break;
                                      }
                                    } else
                                      return validate12.errors = [{ instancePath: instancePath + "/data/actualContexts", schemaPath: "#/components/schemas/thread.add-source/properties/actualContexts/type", keyword: "type", params: { type: "array" } }], !1;
                                  var valid3 = _errs15 === errors;
                                } else
                                  var valid3 = !0;
                                if (valid3) {
                                  if (data3.traceSource !== void 0) {
                                    let _errs19 = errors;
                                    if (typeof data3.traceSource != "string")
                                      return validate12.errors = [{ instancePath: instancePath + "/data/traceSource", schemaPath: "#/components/schemas/thread.add-source/properties/traceSource/type", keyword: "type", params: { type: "string" } }], !1;
                                    var valid3 = _errs19 === errors;
                                  } else
                                    var valid3 = !0;
                                  if (valid3) {
                                    if (data3.openingLink !== void 0) {
                                      let _errs21 = errors;
                                      if (typeof data3.openingLink != "string")
                                        return validate12.errors = [{ instancePath: instancePath + "/data/openingLink", schemaPath: "#/components/schemas/thread.add-source/properties/openingLink/type", keyword: "type", params: { type: "string" } }], !1;
                                      var valid3 = _errs21 === errors;
                                    } else
                                      var valid3 = !0;
                                    if (valid3)
                                      if (data3.openingContext !== void 0) {
                                        let data12 = data3.openingContext, _errs23 = errors;
                                        if (!(data12 && typeof data12 == "object" && !Array.isArray(data12)))
                                          return validate12.errors = [{ instancePath: instancePath + "/data/openingContext", schemaPath: "#/components/schemas/thread.add-source/properties/openingContext/type", keyword: "type", params: { type: "object" } }], !1;
                                        var valid3 = _errs23 === errors;
                                      } else
                                        var valid3 = !0;
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  } else
                    return validate12.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.add-source/type", keyword: "type", params: { type: "object" } }], !1;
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
          if (data.type !== "courses.webauth.thread.trace-demand")
            return validate17.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.trace-demand" } }], !1;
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
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.sourceKey === void 0 && (missing0 = "sourceKey"))
                      return validate17.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-demand/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "sourceKey" || key0 === "contexts" || key0 === "detach" || key0 === "traceSource" || key0 === "opening")) {
                          return validate17.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-demand/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.sourceKey !== void 0) {
                          let _errs8 = errors;
                          if (typeof data3.sourceKey != "string")
                            return validate17.errors = [{ instancePath: instancePath + "/data/sourceKey", schemaPath: "#/components/schemas/thread.trace-demand/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3) {
                          if (data3.contexts !== void 0) {
                            let data5 = data3.contexts, _errs10 = errors;
                            if (errors === _errs10)
                              if (Array.isArray(data5)) {
                                var valid4 = !0;
                                let len0 = data5.length;
                                for (let i0 = 0; i0 < len0; i0++) {
                                  let data6 = data5[i0], _errs12 = errors;
                                  if (!(data6 && typeof data6 == "object" && !Array.isArray(data6)))
                                    return validate17.errors = [{ instancePath: instancePath + "/data/contexts/" + i0, schemaPath: "#/components/schemas/thread.trace-demand/properties/contexts/items/type", keyword: "type", params: { type: "object" } }], !1;
                                  var valid4 = _errs12 === errors;
                                  if (!valid4)
                                    break;
                                }
                              } else
                                return validate17.errors = [{ instancePath: instancePath + "/data/contexts", schemaPath: "#/components/schemas/thread.trace-demand/properties/contexts/type", keyword: "type", params: { type: "array" } }], !1;
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                          if (valid3) {
                            if (data3.detach !== void 0) {
                              let _errs14 = errors;
                              if (typeof data3.detach != "boolean")
                                return validate17.errors = [{ instancePath: instancePath + "/data/detach", schemaPath: "#/components/schemas/thread.trace-demand/properties/detach/type", keyword: "type", params: { type: "boolean" } }], !1;
                              var valid3 = _errs14 === errors;
                            } else
                              var valid3 = !0;
                            if (valid3) {
                              if (data3.traceSource !== void 0) {
                                let _errs16 = errors;
                                if (typeof data3.traceSource != "string")
                                  return validate17.errors = [{ instancePath: instancePath + "/data/traceSource", schemaPath: "#/components/schemas/thread.trace-demand/properties/traceSource/type", keyword: "type", params: { type: "string" } }], !1;
                                var valid3 = _errs16 === errors;
                              } else
                                var valid3 = !0;
                              if (valid3)
                                if (data3.opening !== void 0) {
                                  let data9 = data3.opening, _errs18 = errors;
                                  if (!(data9 && typeof data9 == "object" && !Array.isArray(data9)))
                                    return validate17.errors = [{ instancePath: instancePath + "/data/opening", schemaPath: "#/components/schemas/thread.trace-demand/properties/opening/type", keyword: "type", params: { type: "object" } }], !1;
                                  var valid3 = _errs18 === errors;
                                } else
                                  var valid3 = !0;
                            }
                          }
                        }
                      }
                    }
                  } else
                    return validate17.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-demand/type", keyword: "type", params: { type: "object" } }], !1;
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
var check2 = validate20;
var schema24 = { type: "object", additionalProperties: !1, required: ["capture", "checkpoint", "page", "phase"], properties: { capture: { type: "string", pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" }, checkpoint: { type: "string", pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" }, page: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, phase: { enum: ["start", "sample", "end"] }, scope: { type: "object", additionalProperties: !1, required: ["action", "revision", "consumer", "generation", "seekId", "request"], properties: { action: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, revision: { type: "integer", minimum: 0, maximum: 9007199254740991 }, consumer: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, generation: { anyOf: [{ type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, { type: "integer", minimum: 0, maximum: 9007199254740991 }] }, seekId: { anyOf: [{ type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, { type: "null" }] }, request: { anyOf: [{ type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, { type: "integer", minimum: 0, maximum: 9007199254740991 }] } } } }, allOf: [{ if: { required: ["phase"], properties: { phase: { const: "sample" } } }, then: { required: ["scope"] } }, { if: { required: ["phase"], properties: { phase: { enum: ["start", "end"] } } }, then: { not: { required: ["scope"] } } }] }, pattern4 = new RegExp("^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$", "u"), pattern6 = new RegExp("^[A-Za-z0-9_-]+$", "u"), func2 = (text) => [...text].length;
function validate21(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.trace-checkpoint")
            return validate21.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.trace-checkpoint" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate21.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate21.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors, _errs5 = errors, _errs7 = errors, _errs8 = errors, valid4 = !0, _errs9 = errors;
                if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                  let missing0;
                  if (data3.phase === void 0 && (missing0 = "phase")) {
                    let err0 = {};
                    vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
                  } else if (data3.phase !== void 0 && data3.phase !== "sample") {
                    let err1 = {};
                    vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
                  }
                }
                var _valid0 = _errs9 === errors;
                if (errors = _errs8, vErrors !== null && (_errs8 ? vErrors.length = _errs8 : vErrors = null), _valid0) {
                  let _errs11 = errors;
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing1;
                    if (data3.scope === void 0 && (missing1 = "scope"))
                      return validate21.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-checkpoint/allOf/0/then/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  }
                  var _valid0 = _errs11 === errors;
                  valid4 = _valid0;
                }
                if (!valid4) {
                  let err2 = { instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-checkpoint/allOf/0/if", keyword: "if", params: { failingKeyword: "then" } };
                  return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate21.errors = vErrors, !1;
                }
                var valid3 = _errs7 === errors;
                if (valid3) {
                  let _errs12 = errors, _errs13 = errors, valid6 = !0, _errs14 = errors;
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing2;
                    if (data3.phase === void 0 && (missing2 = "phase")) {
                      let err3 = {};
                      vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
                    } else if (data3.phase !== void 0) {
                      let data5 = data3.phase;
                      if (!(data5 === "start" || data5 === "end")) {
                        let err4 = {};
                        vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++;
                      }
                    }
                  }
                  var _valid1 = _errs14 === errors;
                  if (errors = _errs13, vErrors !== null && (_errs13 ? vErrors.length = _errs13 : vErrors = null), _valid1) {
                    let _errs16 = errors, _errs17 = errors, _errs18 = errors;
                    if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                      let missing3;
                      if (data3.scope === void 0 && (missing3 = "scope")) {
                        let err5 = {};
                        vErrors === null ? vErrors = [err5] : vErrors.push(err5), errors++;
                      }
                    }
                    var valid8 = _errs18 === errors;
                    if (valid8)
                      return validate21.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-checkpoint/allOf/1/then/not", keyword: "not", params: {} }], !1;
                    errors = _errs17, vErrors !== null && (_errs17 ? vErrors.length = _errs17 : vErrors = null);
                    var _valid1 = _errs16 === errors;
                    valid6 = _valid1;
                  }
                  if (!valid6) {
                    let err6 = { instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-checkpoint/allOf/1/if", keyword: "if", params: { failingKeyword: "then" } };
                    return vErrors === null ? vErrors = [err6] : vErrors.push(err6), errors++, validate21.errors = vErrors, !1;
                  }
                  var valid3 = _errs12 === errors;
                }
                if (errors === _errs5)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing4;
                    if (data3.capture === void 0 && (missing4 = "capture") || data3.checkpoint === void 0 && (missing4 = "checkpoint") || data3.page === void 0 && (missing4 = "page") || data3.phase === void 0 && (missing4 = "phase"))
                      return validate21.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-checkpoint/required", keyword: "required", params: { missingProperty: missing4 } }], !1;
                    {
                      let _errs19 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "capture" || key0 === "checkpoint" || key0 === "page" || key0 === "phase" || key0 === "scope")) {
                          return validate21.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-checkpoint/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs19 === errors) {
                        if (data3.capture !== void 0) {
                          let data6 = data3.capture, _errs20 = errors;
                          if (errors === _errs20)
                            if (typeof data6 == "string") {
                              if (!pattern4.test(data6))
                                return validate21.errors = [{ instancePath: instancePath + "/data/capture", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/capture/pattern", keyword: "pattern", params: { pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" } }], !1;
                            } else
                              return validate21.errors = [{ instancePath: instancePath + "/data/capture", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/capture/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid9 = _errs20 === errors;
                        } else
                          var valid9 = !0;
                        if (valid9) {
                          if (data3.checkpoint !== void 0) {
                            let data7 = data3.checkpoint, _errs22 = errors;
                            if (errors === _errs22)
                              if (typeof data7 == "string") {
                                if (!pattern4.test(data7))
                                  return validate21.errors = [{ instancePath: instancePath + "/data/checkpoint", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/checkpoint/pattern", keyword: "pattern", params: { pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" } }], !1;
                              } else
                                return validate21.errors = [{ instancePath: instancePath + "/data/checkpoint", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/checkpoint/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid9 = _errs22 === errors;
                          } else
                            var valid9 = !0;
                          if (valid9) {
                            if (data3.page !== void 0) {
                              let data8 = data3.page, _errs24 = errors;
                              if (errors === _errs24)
                                if (typeof data8 == "string") {
                                  if (func2(data8) > 128)
                                    return validate21.errors = [{ instancePath: instancePath + "/data/page", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/page/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                                  if (!pattern6.test(data8))
                                    return validate21.errors = [{ instancePath: instancePath + "/data/page", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/page/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } }], !1;
                                } else
                                  return validate21.errors = [{ instancePath: instancePath + "/data/page", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/page/type", keyword: "type", params: { type: "string" } }], !1;
                              var valid9 = _errs24 === errors;
                            } else
                              var valid9 = !0;
                            if (valid9) {
                              if (data3.phase !== void 0) {
                                let data9 = data3.phase, _errs26 = errors;
                                if (!(data9 === "start" || data9 === "sample" || data9 === "end"))
                                  return validate21.errors = [{ instancePath: instancePath + "/data/phase", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/phase/enum", keyword: "enum", params: { allowedValues: schema24.properties.phase.enum } }], !1;
                                var valid9 = _errs26 === errors;
                              } else
                                var valid9 = !0;
                              if (valid9)
                                if (data3.scope !== void 0) {
                                  let data10 = data3.scope, _errs27 = errors;
                                  if (errors === _errs27)
                                    if (data10 && typeof data10 == "object" && !Array.isArray(data10)) {
                                      let missing5;
                                      if (data10.action === void 0 && (missing5 = "action") || data10.revision === void 0 && (missing5 = "revision") || data10.consumer === void 0 && (missing5 = "consumer") || data10.generation === void 0 && (missing5 = "generation") || data10.seekId === void 0 && (missing5 = "seekId") || data10.request === void 0 && (missing5 = "request"))
                                        return validate21.errors = [{ instancePath: instancePath + "/data/scope", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/required", keyword: "required", params: { missingProperty: missing5 } }], !1;
                                      {
                                        let _errs29 = errors;
                                        for (let key1 in data10)
                                          if (!(key1 === "action" || key1 === "revision" || key1 === "consumer" || key1 === "generation" || key1 === "seekId" || key1 === "request")) {
                                            return validate21.errors = [{ instancePath: instancePath + "/data/scope", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                            break;
                                          }
                                        if (_errs29 === errors) {
                                          if (data10.action !== void 0) {
                                            let data11 = data10.action, _errs30 = errors;
                                            if (errors === _errs30)
                                              if (typeof data11 == "string") {
                                                if (func2(data11) > 128)
                                                  return validate21.errors = [{ instancePath: instancePath + "/data/scope/action", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/action/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                                                if (!pattern6.test(data11))
                                                  return validate21.errors = [{ instancePath: instancePath + "/data/scope/action", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/action/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } }], !1;
                                              } else
                                                return validate21.errors = [{ instancePath: instancePath + "/data/scope/action", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/action/type", keyword: "type", params: { type: "string" } }], !1;
                                            var valid10 = _errs30 === errors;
                                          } else
                                            var valid10 = !0;
                                          if (valid10) {
                                            if (data10.revision !== void 0) {
                                              let data12 = data10.revision, _errs32 = errors;
                                              if (!(typeof data12 == "number" && !(data12 % 1) && !isNaN(data12)))
                                                return validate21.errors = [{ instancePath: instancePath + "/data/scope/revision", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/revision/type", keyword: "type", params: { type: "integer" } }], !1;
                                              if (errors === _errs32 && typeof data12 == "number") {
                                                if (data12 > 9007199254740991 || isNaN(data12))
                                                  return validate21.errors = [{ instancePath: instancePath + "/data/scope/revision", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/revision/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                if (data12 < 0 || isNaN(data12))
                                                  return validate21.errors = [{ instancePath: instancePath + "/data/scope/revision", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/revision/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                              }
                                              var valid10 = _errs32 === errors;
                                            } else
                                              var valid10 = !0;
                                            if (valid10) {
                                              if (data10.consumer !== void 0) {
                                                let data13 = data10.consumer, _errs34 = errors;
                                                if (errors === _errs34)
                                                  if (typeof data13 == "string") {
                                                    if (func2(data13) > 128)
                                                      return validate21.errors = [{ instancePath: instancePath + "/data/scope/consumer", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/consumer/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                                                    if (!pattern6.test(data13))
                                                      return validate21.errors = [{ instancePath: instancePath + "/data/scope/consumer", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/consumer/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } }], !1;
                                                  } else
                                                    return validate21.errors = [{ instancePath: instancePath + "/data/scope/consumer", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/consumer/type", keyword: "type", params: { type: "string" } }], !1;
                                                var valid10 = _errs34 === errors;
                                              } else
                                                var valid10 = !0;
                                              if (valid10) {
                                                if (data10.generation !== void 0) {
                                                  let data14 = data10.generation, _errs36 = errors, _errs37 = errors, valid11 = !1, _errs38 = errors;
                                                  if (errors === _errs38)
                                                    if (typeof data14 == "string") {
                                                      if (func2(data14) > 128) {
                                                        let err7 = { instancePath: instancePath + "/data/scope/generation", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/generation/anyOf/0/maxLength", keyword: "maxLength", params: { limit: 128 } };
                                                        vErrors === null ? vErrors = [err7] : vErrors.push(err7), errors++;
                                                      } else if (!pattern6.test(data14)) {
                                                        let err8 = { instancePath: instancePath + "/data/scope/generation", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/generation/anyOf/0/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } };
                                                        vErrors === null ? vErrors = [err8] : vErrors.push(err8), errors++;
                                                      }
                                                    } else {
                                                      let err9 = { instancePath: instancePath + "/data/scope/generation", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/generation/anyOf/0/type", keyword: "type", params: { type: "string" } };
                                                      vErrors === null ? vErrors = [err9] : vErrors.push(err9), errors++;
                                                    }
                                                  var _valid2 = _errs38 === errors;
                                                  if (valid11 = valid11 || _valid2, !valid11) {
                                                    let _errs40 = errors;
                                                    if (!(typeof data14 == "number" && !(data14 % 1) && !isNaN(data14))) {
                                                      let err10 = { instancePath: instancePath + "/data/scope/generation", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/generation/anyOf/1/type", keyword: "type", params: { type: "integer" } };
                                                      vErrors === null ? vErrors = [err10] : vErrors.push(err10), errors++;
                                                    }
                                                    if (errors === _errs40 && typeof data14 == "number") {
                                                      if (data14 > 9007199254740991 || isNaN(data14)) {
                                                        let err11 = { instancePath: instancePath + "/data/scope/generation", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/generation/anyOf/1/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } };
                                                        vErrors === null ? vErrors = [err11] : vErrors.push(err11), errors++;
                                                      } else if (data14 < 0 || isNaN(data14)) {
                                                        let err12 = { instancePath: instancePath + "/data/scope/generation", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/generation/anyOf/1/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                                        vErrors === null ? vErrors = [err12] : vErrors.push(err12), errors++;
                                                      }
                                                    }
                                                    var _valid2 = _errs40 === errors;
                                                    valid11 = valid11 || _valid2;
                                                  }
                                                  if (valid11)
                                                    errors = _errs37, vErrors !== null && (_errs37 ? vErrors.length = _errs37 : vErrors = null);
                                                  else {
                                                    let err13 = { instancePath: instancePath + "/data/scope/generation", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/generation/anyOf", keyword: "anyOf", params: {} };
                                                    return vErrors === null ? vErrors = [err13] : vErrors.push(err13), errors++, validate21.errors = vErrors, !1;
                                                  }
                                                  var valid10 = _errs36 === errors;
                                                } else
                                                  var valid10 = !0;
                                                if (valid10) {
                                                  if (data10.seekId !== void 0) {
                                                    let data15 = data10.seekId, _errs42 = errors, _errs43 = errors, valid12 = !1, _errs44 = errors;
                                                    if (errors === _errs44)
                                                      if (typeof data15 == "string") {
                                                        if (func2(data15) > 128) {
                                                          let err14 = { instancePath: instancePath + "/data/scope/seekId", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/seekId/anyOf/0/maxLength", keyword: "maxLength", params: { limit: 128 } };
                                                          vErrors === null ? vErrors = [err14] : vErrors.push(err14), errors++;
                                                        } else if (!pattern6.test(data15)) {
                                                          let err15 = { instancePath: instancePath + "/data/scope/seekId", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/seekId/anyOf/0/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } };
                                                          vErrors === null ? vErrors = [err15] : vErrors.push(err15), errors++;
                                                        }
                                                      } else {
                                                        let err16 = { instancePath: instancePath + "/data/scope/seekId", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/seekId/anyOf/0/type", keyword: "type", params: { type: "string" } };
                                                        vErrors === null ? vErrors = [err16] : vErrors.push(err16), errors++;
                                                      }
                                                    var _valid3 = _errs44 === errors;
                                                    if (valid12 = valid12 || _valid3, !valid12) {
                                                      let _errs46 = errors;
                                                      if (data15 !== null) {
                                                        let err17 = { instancePath: instancePath + "/data/scope/seekId", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/seekId/anyOf/1/type", keyword: "type", params: { type: "null" } };
                                                        vErrors === null ? vErrors = [err17] : vErrors.push(err17), errors++;
                                                      }
                                                      var _valid3 = _errs46 === errors;
                                                      valid12 = valid12 || _valid3;
                                                    }
                                                    if (valid12)
                                                      errors = _errs43, vErrors !== null && (_errs43 ? vErrors.length = _errs43 : vErrors = null);
                                                    else {
                                                      let err18 = { instancePath: instancePath + "/data/scope/seekId", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/seekId/anyOf", keyword: "anyOf", params: {} };
                                                      return vErrors === null ? vErrors = [err18] : vErrors.push(err18), errors++, validate21.errors = vErrors, !1;
                                                    }
                                                    var valid10 = _errs42 === errors;
                                                  } else
                                                    var valid10 = !0;
                                                  if (valid10)
                                                    if (data10.request !== void 0) {
                                                      let data16 = data10.request, _errs48 = errors, _errs49 = errors, valid13 = !1, _errs50 = errors;
                                                      if (errors === _errs50)
                                                        if (typeof data16 == "string") {
                                                          if (func2(data16) > 128) {
                                                            let err19 = { instancePath: instancePath + "/data/scope/request", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/request/anyOf/0/maxLength", keyword: "maxLength", params: { limit: 128 } };
                                                            vErrors === null ? vErrors = [err19] : vErrors.push(err19), errors++;
                                                          } else if (!pattern6.test(data16)) {
                                                            let err20 = { instancePath: instancePath + "/data/scope/request", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/request/anyOf/0/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } };
                                                            vErrors === null ? vErrors = [err20] : vErrors.push(err20), errors++;
                                                          }
                                                        } else {
                                                          let err21 = { instancePath: instancePath + "/data/scope/request", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/request/anyOf/0/type", keyword: "type", params: { type: "string" } };
                                                          vErrors === null ? vErrors = [err21] : vErrors.push(err21), errors++;
                                                        }
                                                      var _valid4 = _errs50 === errors;
                                                      if (valid13 = valid13 || _valid4, !valid13) {
                                                        let _errs52 = errors;
                                                        if (!(typeof data16 == "number" && !(data16 % 1) && !isNaN(data16))) {
                                                          let err22 = { instancePath: instancePath + "/data/scope/request", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/request/anyOf/1/type", keyword: "type", params: { type: "integer" } };
                                                          vErrors === null ? vErrors = [err22] : vErrors.push(err22), errors++;
                                                        }
                                                        if (errors === _errs52 && typeof data16 == "number") {
                                                          if (data16 > 9007199254740991 || isNaN(data16)) {
                                                            let err23 = { instancePath: instancePath + "/data/scope/request", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/request/anyOf/1/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } };
                                                            vErrors === null ? vErrors = [err23] : vErrors.push(err23), errors++;
                                                          } else if (data16 < 0 || isNaN(data16)) {
                                                            let err24 = { instancePath: instancePath + "/data/scope/request", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/request/anyOf/1/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                                            vErrors === null ? vErrors = [err24] : vErrors.push(err24), errors++;
                                                          }
                                                        }
                                                        var _valid4 = _errs52 === errors;
                                                        valid13 = valid13 || _valid4;
                                                      }
                                                      if (valid13)
                                                        errors = _errs49, vErrors !== null && (_errs49 ? vErrors.length = _errs49 : vErrors = null);
                                                      else {
                                                        let err25 = { instancePath: instancePath + "/data/scope/request", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/properties/request/anyOf", keyword: "anyOf", params: {} };
                                                        return vErrors === null ? vErrors = [err25] : vErrors.push(err25), errors++, validate21.errors = vErrors, !1;
                                                      }
                                                      var valid10 = _errs48 === errors;
                                                    } else
                                                      var valid10 = !0;
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    } else
                                      return validate21.errors = [{ instancePath: instancePath + "/data/scope", schemaPath: "#/components/schemas/thread.trace-checkpoint/properties/scope/type", keyword: "type", params: { type: "object" } }], !1;
                                  var valid9 = _errs27 === errors;
                                } else
                                  var valid9 = !0;
                            }
                          }
                        }
                      }
                    }
                  } else
                    return validate21.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.trace-checkpoint/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate21.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate21.errors = vErrors, errors === 0;
}
function validate20(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate21(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate21.errors : vErrors.concat(validate21.errors), errors = vErrors.length), validate20.errors = vErrors, errors === 0;
}
var check3 = validate24;
var schema27 = { type: "object", additionalProperties: !1, required: ["sourceKey", "fileIndex"], properties: { sourceKey: { type: "string" }, fileIndex: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, forecast: { type: "boolean", description: "Whether the arrival forecast is wanted too." } } };
function validate25(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.file-stats")
            return validate25.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.file-stats" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate25.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate25.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.sourceKey === void 0 && (missing0 = "sourceKey") || data3.fileIndex === void 0 && (missing0 = "fileIndex"))
                      return validate25.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.file-stats/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "sourceKey" || key0 === "fileIndex" || key0 === "forecast")) {
                          return validate25.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.file-stats/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.sourceKey !== void 0) {
                          let _errs8 = errors;
                          if (typeof data3.sourceKey != "string")
                            return validate25.errors = [{ instancePath: instancePath + "/data/sourceKey", schemaPath: "#/components/schemas/thread.file-stats/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3) {
                          if (data3.fileIndex !== void 0) {
                            let data5 = data3.fileIndex, _errs10 = errors;
                            if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5)) && data5 !== null)
                              return validate25.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/thread.file-stats/properties/fileIndex/type", keyword: "type", params: { type: schema27.properties.fileIndex.type } }], !1;
                            if (errors === _errs10 && typeof data5 == "number") {
                              if (data5 > 9007199254740991 || isNaN(data5))
                                return validate25.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/thread.file-stats/properties/fileIndex/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                              if (data5 < 0 || isNaN(data5))
                                return validate25.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/thread.file-stats/properties/fileIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                            }
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                          if (valid3)
                            if (data3.forecast !== void 0) {
                              let _errs12 = errors;
                              if (typeof data3.forecast != "boolean")
                                return validate25.errors = [{ instancePath: instancePath + "/data/forecast", schemaPath: "#/components/schemas/thread.file-stats/properties/forecast/type", keyword: "type", params: { type: "boolean" } }], !1;
                              var valid3 = _errs12 === errors;
                            } else
                              var valid3 = !0;
                        }
                      }
                    }
                  } else
                    return validate25.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.file-stats/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate25.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate25.errors = vErrors, errors === 0;
}
function validate24(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate25(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate25.errors : vErrors.concat(validate25.errors), errors = vErrors.length), validate24.errors = vErrors, errors === 0;
}
var check4 = validate28;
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
          if (data.type !== "courses.webauth.thread.torrent-totals")
            return validate29.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.torrent-totals" } }], !1;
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
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                    for (let key0 in data3) {
                      return validate29.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.torrent-totals/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  else
                    return validate29.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.torrent-totals/type", keyword: "type", params: { type: "object" } }], !1;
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
var check5 = validate32;
function validate33(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.held-torrents")
            return validate33.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.held-torrents" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate33.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate33.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                    for (let key0 in data3) {
                      return validate33.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.held-torrents/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  else
                    return validate33.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.held-torrents/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate33.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate33.errors = vErrors, errors === 0;
}
function validate32(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate33(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate33.errors : vErrors.concat(validate33.errors), errors = vErrors.length), validate32.errors = vErrors, errors === 0;
}
var check6 = validate36;
var schema36 = { type: "object", additionalProperties: !1, required: ["sourceKey", "fileIndex", "zones"], properties: { sourceKey: { type: "string" }, fileIndex: { $ref: "#/components/schemas/whole" }, zones: { type: "array", items: { type: "object", additionalProperties: !1, required: ["byteStart", "byteEnd"], properties: { byteStart: { $ref: "#/components/schemas/whole" }, byteEnd: { $ref: "#/components/schemas/whole" }, priority: { type: "number" }, urgent: { type: "boolean" }, behind: { type: "boolean" }, deferred: { type: "boolean" }, deadlineAt: { type: ["number", "null"], description: "When the bytes are needed, on the wall clock; Infinity for a zone that no instant ends." }, standing: { type: "boolean" }, downloadOnly: { type: "boolean" }, requestId: { type: "string" }, order: { $ref: "#/components/schemas/whole" } } } }, durationSeconds: { type: ["number", "null"] }, postedAt: { type: "number" }, mapWork: { type: "object", additionalProperties: !1, required: ["relatedJob", "relatedJobOwner"], properties: { relatedJob: { type: "string" }, relatedJobOwner: { type: "string" } } }, mapDemands: { type: "array", items: { type: "object" }, description: "Evidence of a trace: checked where it is read." }, observeOnly: { type: "boolean" } } };
var func8 = Object.prototype.hasOwnProperty;
function validate39(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex") || data.zones === void 0 && (missing0 = "zones"))
        return validate39.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex" || key0 === "zones" || key0 === "durationSeconds" || key0 === "postedAt" || key0 === "mapWork" || key0 === "mapDemands" || key0 === "observeOnly")) {
            return validate39.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate39.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate39.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate39.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate39.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.zones !== void 0) {
                let data2 = data.zones, _errs7 = errors;
                if (errors === _errs7)
                  if (Array.isArray(data2)) {
                    var valid2 = !0;
                    let len0 = data2.length;
                    for (let i0 = 0; i0 < len0; i0++) {
                      let data3 = data2[i0], _errs9 = errors;
                      if (errors === _errs9)
                        if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                          let missing1;
                          if (data3.byteStart === void 0 && (missing1 = "byteStart") || data3.byteEnd === void 0 && (missing1 = "byteEnd"))
                            return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0, schemaPath: "#/properties/zones/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                          {
                            let _errs11 = errors;
                            for (let key1 in data3)
                              if (!func8.call(schema36.properties.zones.items.properties, key1)) {
                                return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0, schemaPath: "#/properties/zones/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                break;
                              }
                            if (_errs11 === errors) {
                              if (data3.byteStart !== void 0) {
                                let data4 = data3.byteStart, _errs12 = errors, _errs13 = errors;
                                if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4)))
                                  return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/byteStart", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                if (errors === _errs13 && typeof data4 == "number") {
                                  if (data4 > 9007199254740991 || isNaN(data4))
                                    return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/byteStart", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                  if (data4 < 0 || isNaN(data4))
                                    return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/byteStart", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                }
                                var valid3 = _errs12 === errors;
                              } else
                                var valid3 = !0;
                              if (valid3) {
                                if (data3.byteEnd !== void 0) {
                                  let data5 = data3.byteEnd, _errs15 = errors, _errs16 = errors;
                                  if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5)))
                                    return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/byteEnd", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                  if (errors === _errs16 && typeof data5 == "number") {
                                    if (data5 > 9007199254740991 || isNaN(data5))
                                      return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/byteEnd", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                    if (data5 < 0 || isNaN(data5))
                                      return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/byteEnd", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  }
                                  var valid3 = _errs15 === errors;
                                } else
                                  var valid3 = !0;
                                if (valid3) {
                                  if (data3.priority !== void 0) {
                                    let _errs18 = errors;
                                    if (typeof data3.priority != "number")
                                      return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/priority", schemaPath: "#/properties/zones/items/properties/priority/type", keyword: "type", params: { type: "number" } }], !1;
                                    var valid3 = _errs18 === errors;
                                  } else
                                    var valid3 = !0;
                                  if (valid3) {
                                    if (data3.urgent !== void 0) {
                                      let _errs20 = errors;
                                      if (typeof data3.urgent != "boolean")
                                        return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/urgent", schemaPath: "#/properties/zones/items/properties/urgent/type", keyword: "type", params: { type: "boolean" } }], !1;
                                      var valid3 = _errs20 === errors;
                                    } else
                                      var valid3 = !0;
                                    if (valid3) {
                                      if (data3.behind !== void 0) {
                                        let _errs22 = errors;
                                        if (typeof data3.behind != "boolean")
                                          return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/behind", schemaPath: "#/properties/zones/items/properties/behind/type", keyword: "type", params: { type: "boolean" } }], !1;
                                        var valid3 = _errs22 === errors;
                                      } else
                                        var valid3 = !0;
                                      if (valid3) {
                                        if (data3.deferred !== void 0) {
                                          let _errs24 = errors;
                                          if (typeof data3.deferred != "boolean")
                                            return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/deferred", schemaPath: "#/properties/zones/items/properties/deferred/type", keyword: "type", params: { type: "boolean" } }], !1;
                                          var valid3 = _errs24 === errors;
                                        } else
                                          var valid3 = !0;
                                        if (valid3) {
                                          if (data3.deadlineAt !== void 0) {
                                            let data10 = data3.deadlineAt, _errs26 = errors;
                                            if (typeof data10 != "number" && data10 !== null)
                                              return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/deadlineAt", schemaPath: "#/properties/zones/items/properties/deadlineAt/type", keyword: "type", params: { type: schema36.properties.zones.items.properties.deadlineAt.type } }], !1;
                                            var valid3 = _errs26 === errors;
                                          } else
                                            var valid3 = !0;
                                          if (valid3) {
                                            if (data3.standing !== void 0) {
                                              let _errs28 = errors;
                                              if (typeof data3.standing != "boolean")
                                                return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/standing", schemaPath: "#/properties/zones/items/properties/standing/type", keyword: "type", params: { type: "boolean" } }], !1;
                                              var valid3 = _errs28 === errors;
                                            } else
                                              var valid3 = !0;
                                            if (valid3) {
                                              if (data3.downloadOnly !== void 0) {
                                                let _errs30 = errors;
                                                if (typeof data3.downloadOnly != "boolean")
                                                  return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/downloadOnly", schemaPath: "#/properties/zones/items/properties/downloadOnly/type", keyword: "type", params: { type: "boolean" } }], !1;
                                                var valid3 = _errs30 === errors;
                                              } else
                                                var valid3 = !0;
                                              if (valid3) {
                                                if (data3.requestId !== void 0) {
                                                  let _errs32 = errors;
                                                  if (typeof data3.requestId != "string")
                                                    return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/requestId", schemaPath: "#/properties/zones/items/properties/requestId/type", keyword: "type", params: { type: "string" } }], !1;
                                                  var valid3 = _errs32 === errors;
                                                } else
                                                  var valid3 = !0;
                                                if (valid3)
                                                  if (data3.order !== void 0) {
                                                    let data14 = data3.order, _errs34 = errors, _errs35 = errors;
                                                    if (!(typeof data14 == "number" && !(data14 % 1) && !isNaN(data14)))
                                                      return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/order", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                                    if (errors === _errs35 && typeof data14 == "number") {
                                                      if (data14 > 9007199254740991 || isNaN(data14))
                                                        return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/order", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                      if (data14 < 0 || isNaN(data14))
                                                        return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0 + "/order", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                    }
                                                    var valid3 = _errs34 === errors;
                                                  } else
                                                    var valid3 = !0;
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
                          return validate39.errors = [{ instancePath: instancePath + "/zones/" + i0, schemaPath: "#/properties/zones/items/type", keyword: "type", params: { type: "object" } }], !1;
                      var valid2 = _errs9 === errors;
                      if (!valid2)
                        break;
                    }
                  } else
                    return validate39.errors = [{ instancePath: instancePath + "/zones", schemaPath: "#/properties/zones/type", keyword: "type", params: { type: "array" } }], !1;
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.durationSeconds !== void 0) {
                  let data15 = data.durationSeconds, _errs37 = errors;
                  if (typeof data15 != "number" && data15 !== null)
                    return validate39.errors = [{ instancePath: instancePath + "/durationSeconds", schemaPath: "#/properties/durationSeconds/type", keyword: "type", params: { type: schema36.properties.durationSeconds.type } }], !1;
                  var valid0 = _errs37 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.postedAt !== void 0) {
                    let _errs39 = errors;
                    if (typeof data.postedAt != "number")
                      return validate39.errors = [{ instancePath: instancePath + "/postedAt", schemaPath: "#/properties/postedAt/type", keyword: "type", params: { type: "number" } }], !1;
                    var valid0 = _errs39 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.mapWork !== void 0) {
                      let data17 = data.mapWork, _errs41 = errors;
                      if (errors === _errs41)
                        if (data17 && typeof data17 == "object" && !Array.isArray(data17)) {
                          let missing2;
                          if (data17.relatedJob === void 0 && (missing2 = "relatedJob") || data17.relatedJobOwner === void 0 && (missing2 = "relatedJobOwner"))
                            return validate39.errors = [{ instancePath: instancePath + "/mapWork", schemaPath: "#/properties/mapWork/required", keyword: "required", params: { missingProperty: missing2 } }], !1;
                          {
                            let _errs43 = errors;
                            for (let key2 in data17)
                              if (!(key2 === "relatedJob" || key2 === "relatedJobOwner")) {
                                return validate39.errors = [{ instancePath: instancePath + "/mapWork", schemaPath: "#/properties/mapWork/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                                break;
                              }
                            if (_errs43 === errors) {
                              if (data17.relatedJob !== void 0) {
                                let _errs44 = errors;
                                if (typeof data17.relatedJob != "string")
                                  return validate39.errors = [{ instancePath: instancePath + "/mapWork/relatedJob", schemaPath: "#/properties/mapWork/properties/relatedJob/type", keyword: "type", params: { type: "string" } }], !1;
                                var valid7 = _errs44 === errors;
                              } else
                                var valid7 = !0;
                              if (valid7)
                                if (data17.relatedJobOwner !== void 0) {
                                  let _errs46 = errors;
                                  if (typeof data17.relatedJobOwner != "string")
                                    return validate39.errors = [{ instancePath: instancePath + "/mapWork/relatedJobOwner", schemaPath: "#/properties/mapWork/properties/relatedJobOwner/type", keyword: "type", params: { type: "string" } }], !1;
                                  var valid7 = _errs46 === errors;
                                } else
                                  var valid7 = !0;
                            }
                          }
                        } else
                          return validate39.errors = [{ instancePath: instancePath + "/mapWork", schemaPath: "#/properties/mapWork/type", keyword: "type", params: { type: "object" } }], !1;
                      var valid0 = _errs41 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.mapDemands !== void 0) {
                        let data20 = data.mapDemands, _errs48 = errors;
                        if (errors === _errs48)
                          if (Array.isArray(data20)) {
                            var valid8 = !0;
                            let len1 = data20.length;
                            for (let i1 = 0; i1 < len1; i1++) {
                              let data21 = data20[i1], _errs50 = errors;
                              if (!(data21 && typeof data21 == "object" && !Array.isArray(data21)))
                                return validate39.errors = [{ instancePath: instancePath + "/mapDemands/" + i1, schemaPath: "#/properties/mapDemands/items/type", keyword: "type", params: { type: "object" } }], !1;
                              var valid8 = _errs50 === errors;
                              if (!valid8)
                                break;
                            }
                          } else
                            return validate39.errors = [{ instancePath: instancePath + "/mapDemands", schemaPath: "#/properties/mapDemands/type", keyword: "type", params: { type: "array" } }], !1;
                        var valid0 = _errs48 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0)
                        if (data.observeOnly !== void 0) {
                          let _errs52 = errors;
                          if (typeof data.observeOnly != "boolean")
                            return validate39.errors = [{ instancePath: instancePath + "/observeOnly", schemaPath: "#/properties/observeOnly/type", keyword: "type", params: { type: "boolean" } }], !1;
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
    } else
      return validate39.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate39.errors = vErrors, errors === 0;
}
function validate37(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.priority-map")
            return validate37.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.priority-map" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate37.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate37.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate39(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate39.errors : vErrors.concat(validate39.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate37.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate37.errors = vErrors, errors === 0;
}
function validate36(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate37(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate37.errors : vErrors.concat(validate37.errors), errors = vErrors.length), validate36.errors = vErrors, errors === 0;
}
var check7 = validate42;
var schema43 = { type: "object", additionalProperties: !1, required: ["bytesPerSecond", "because"], properties: { bytesPerSecond: { type: ["number", "null"], description: "null for no limit." }, because: { type: "string" } } };
function validate43(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.download-rate")
            return validate43.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.download-rate" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate43.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate43.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.bytesPerSecond === void 0 && (missing0 = "bytesPerSecond") || data3.because === void 0 && (missing0 = "because"))
                      return validate43.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.download-rate/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "bytesPerSecond" || key0 === "because")) {
                          return validate43.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.download-rate/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.bytesPerSecond !== void 0) {
                          let data4 = data3.bytesPerSecond, _errs8 = errors;
                          if (typeof data4 != "number" && data4 !== null)
                            return validate43.errors = [{ instancePath: instancePath + "/data/bytesPerSecond", schemaPath: "#/components/schemas/thread.download-rate/properties/bytesPerSecond/type", keyword: "type", params: { type: schema43.properties.bytesPerSecond.type } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3)
                          if (data3.because !== void 0) {
                            let _errs10 = errors;
                            if (typeof data3.because != "string")
                              return validate43.errors = [{ instancePath: instancePath + "/data/because", schemaPath: "#/components/schemas/thread.download-rate/properties/because/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                      }
                    }
                  } else
                    return validate43.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.download-rate/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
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
var check8 = validate46;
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
          if (data.type !== "courses.webauth.thread.speculative-hold")
            return validate47.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.speculative-hold" } }], !1;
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
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.held === void 0 && (missing0 = "held") || data3.because === void 0 && (missing0 = "because"))
                      return validate47.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.speculative-hold/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "held" || key0 === "because")) {
                          return validate47.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.speculative-hold/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.held !== void 0) {
                          let _errs8 = errors;
                          if (typeof data3.held != "boolean")
                            return validate47.errors = [{ instancePath: instancePath + "/data/held", schemaPath: "#/components/schemas/thread.speculative-hold/properties/held/type", keyword: "type", params: { type: "boolean" } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3)
                          if (data3.because !== void 0) {
                            let _errs10 = errors;
                            if (typeof data3.because != "string")
                              return validate47.errors = [{ instancePath: instancePath + "/data/because", schemaPath: "#/components/schemas/thread.speculative-hold/properties/because/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                      }
                    }
                  } else
                    return validate47.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.speculative-hold/type", keyword: "type", params: { type: "object" } }], !1;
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
var check9 = validate50;
var schema49 = { type: "object", additionalProperties: !1, required: ["sourceKey", "fileIndex", "start", "end"], properties: { sourceKey: { type: "string" }, fileIndex: { $ref: "#/components/schemas/whole" }, start: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991, description: "null for the first byte of the file." }, end: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991, description: "Inclusive; null for the last byte of the file." } } };
function validate53(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex") || data.start === void 0 && (missing0 = "start") || data.end === void 0 && (missing0 = "end"))
        return validate53.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex" || key0 === "start" || key0 === "end")) {
            return validate53.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate53.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate53.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate53.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate53.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.start !== void 0) {
                let data2 = data.start, _errs7 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)) && data2 !== null)
                  return validate53.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/properties/start/type", keyword: "type", params: { type: schema49.properties.start.type } }], !1;
                if (errors === _errs7 && typeof data2 == "number") {
                  if (data2 > 9007199254740991 || isNaN(data2))
                    return validate53.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/properties/start/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                  if (data2 < 0 || isNaN(data2))
                    return validate53.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/properties/start/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                }
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.end !== void 0) {
                  let data3 = data.end, _errs9 = errors;
                  if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)) && data3 !== null)
                    return validate53.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/properties/end/type", keyword: "type", params: { type: schema49.properties.end.type } }], !1;
                  if (errors === _errs9 && typeof data3 == "number") {
                    if (data3 > 9007199254740991 || isNaN(data3))
                      return validate53.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/properties/end/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                    if (data3 < 0 || isNaN(data3))
                      return validate53.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/properties/end/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                  }
                  var valid0 = _errs9 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate53.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate53.errors = vErrors, errors === 0;
}
function validate51(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.read-range")
            return validate51.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.read-range" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate51.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate51.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate53(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate53.errors : vErrors.concat(validate53.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate51.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate51.errors = vErrors, errors === 0;
}
function validate50(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate51(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate51.errors : vErrors.concat(validate51.errors), errors = vErrors.length), validate50.errors = vErrors, errors === 0;
}
var check10 = validate56;
function validate57(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate57.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.cancel-read")
            return validate57.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.cancel-read" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate57.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2))
                  for (let key0 in data2) {
                    return validate57.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.cancel-read/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                    break;
                  }
                else
                  return validate57.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.cancel-read/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate57.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate57.errors = vErrors, errors === 0;
}
function validate56(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate57(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate57.errors : vErrors.concat(validate57.errors), errors = vErrors.length), validate56.errors = vErrors, errors === 0;
}
var check11 = validate60;
function validate63(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex"))
        return validate63.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex")) {
            return validate63.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate63.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate63.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate63.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate63.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate63.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate63.errors = vErrors, errors === 0;
}
function validate61(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.held-ranges")
            return validate61.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.held-ranges" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate61.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate61.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate63(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate63.errors : vErrors.concat(validate63.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate61.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate61.errors = vErrors, errors === 0;
}
function validate60(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate61(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate61.errors : vErrors.concat(validate61.errors), errors = vErrors.length), validate60.errors = vErrors, errors === 0;
}
var check12 = validate66;
function validate69(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex") || data.start === void 0 && (missing0 = "start") || data.end === void 0 && (missing0 = "end"))
        return validate69.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex" || key0 === "start" || key0 === "end")) {
            return validate69.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate69.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate69.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate69.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate69.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.start !== void 0) {
                let data2 = data.start, _errs7 = errors, _errs8 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                  return validate69.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                if (errors === _errs8 && typeof data2 == "number") {
                  if (data2 > 9007199254740991 || isNaN(data2))
                    return validate69.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                  if (data2 < 0 || isNaN(data2))
                    return validate69.errors = [{ instancePath: instancePath + "/start", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                }
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.end !== void 0) {
                  let data3 = data.end, _errs10 = errors, _errs11 = errors;
                  if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                    return validate69.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                  if (errors === _errs11 && typeof data3 == "number") {
                    if (data3 > 9007199254740991 || isNaN(data3))
                      return validate69.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                    if (data3 < 0 || isNaN(data3))
                      return validate69.errors = [{ instancePath: instancePath + "/end", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                  }
                  var valid0 = _errs10 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate69.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate69.errors = vErrors, errors === 0;
}
function validate67(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.read-held")
            return validate67.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.read-held" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate67.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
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
                let _errs4 = errors;
                validate69(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate69.errors : vErrors.concat(validate69.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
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
var check13 = validate72;
function validate76(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (Array.isArray(data)) {
      if (data.length > 2)
        return validate76.errors = [{ instancePath, schemaPath: "#/maxItems", keyword: "maxItems", params: { limit: 2 } }], !1;
      if (data.length < 2)
        return validate76.errors = [{ instancePath, schemaPath: "#/minItems", keyword: "minItems", params: { limit: 2 } }], !1;
      {
        var valid0 = !0;
        let len0 = data.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data0 = data[i0], _errs1 = errors, _errs2 = errors;
          if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0)))
            return validate76.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
          if (errors === _errs2 && typeof data0 == "number") {
            if (data0 > 9007199254740991 || isNaN(data0))
              return validate76.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
            if (data0 < 0 || isNaN(data0))
              return validate76.errors = [{ instancePath: instancePath + "/" + i0, schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
          }
          var valid0 = _errs1 === errors;
          if (!valid0)
            break;
        }
      }
    } else
      return validate76.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "array" } }], !1;
  return validate76.errors = vErrors, errors === 0;
}
function validate75(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex") || data.ranges === void 0 && (missing0 = "ranges") || data.maxBytes === void 0 && (missing0 = "maxBytes"))
        return validate75.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex" || key0 === "ranges" || key0 === "maxBytes")) {
            return validate75.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate75.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate75.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate75.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate75.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.ranges !== void 0) {
                let data2 = data.ranges, _errs7 = errors;
                if (errors === _errs7)
                  if (Array.isArray(data2)) {
                    var valid2 = !0;
                    let len0 = data2.length;
                    for (let i0 = 0; i0 < len0; i0++) {
                      let _errs9 = errors;
                      validate76(data2[i0], { instancePath: instancePath + "/ranges/" + i0, parentData: data2, parentDataProperty: i0, rootData }) || (vErrors = vErrors === null ? validate76.errors : vErrors.concat(validate76.errors), errors = vErrors.length);
                      var valid2 = _errs9 === errors;
                      if (!valid2)
                        break;
                    }
                  } else
                    return validate75.errors = [{ instancePath: instancePath + "/ranges", schemaPath: "#/properties/ranges/type", keyword: "type", params: { type: "array" } }], !1;
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.maxBytes !== void 0) {
                  let data4 = data.maxBytes, _errs10 = errors, _errs11 = errors;
                  if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4)))
                    return validate75.errors = [{ instancePath: instancePath + "/maxBytes", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                  if (errors === _errs11 && typeof data4 == "number") {
                    if (data4 > 9007199254740991 || isNaN(data4))
                      return validate75.errors = [{ instancePath: instancePath + "/maxBytes", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                    if (data4 < 0 || isNaN(data4))
                      return validate75.errors = [{ instancePath: instancePath + "/maxBytes", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                  }
                  var valid0 = _errs10 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate75.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate75.errors = vErrors, errors === 0;
}
function validate73(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.read-held-ranges")
            return validate73.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.read-held-ranges" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate73.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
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
                let _errs4 = errors;
                validate75(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate75.errors : vErrors.concat(validate75.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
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
var check14 = validate80;
function validate83(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex"))
        return validate83.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex")) {
            return validate83.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate83.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate83.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate83.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate83.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate83.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate83.errors = vErrors, errors === 0;
}
function validate81(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.acquire-whole-file")
            return validate81.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.acquire-whole-file" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate81.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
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
                let _errs4 = errors;
                validate83(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate83.errors : vErrors.concat(validate83.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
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
var check15 = validate86;
function validate89(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.token === void 0 && (missing0 = "token"))
        return validate89.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "token" || key0 === "isGone")) {
            return validate89.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.token !== void 0) {
            let data0 = data.token, _errs2 = errors;
            if (errors === errors)
              if (typeof data0 == "string") {
                if (!pattern0.test(data0))
                  return validate89.errors = [{ instancePath: instancePath + "/token", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
              } else
                return validate89.errors = [{ instancePath: instancePath + "/token", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.isGone !== void 0) {
              let _errs5 = errors;
              if (data.isGone !== !0)
                return validate89.errors = [{ instancePath: instancePath + "/isGone", schemaPath: "#/properties/isGone/const", keyword: "const", params: { allowedValue: !0 } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate89.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate89.errors = vErrors, errors === 0;
}
function validate87(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.release-whole-file")
            return validate87.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.release-whole-file" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate87.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate87.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate89(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate89.errors : vErrors.concat(validate89.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate87.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate87.errors = vErrors, errors === 0;
}
function validate86(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate87(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate87.errors : vErrors.concat(validate87.errors), errors = vErrors.length), validate86.errors = vErrors, errors === 0;
}
var check16 = validate92;
function validate95(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.bytes === void 0 && (missing0 = "bytes"))
        return validate95.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "bytes") {
            return validate95.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.bytes !== void 0) {
          let data0 = data.bytes, _errs3 = errors;
          if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0)))
            return validate95.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
          if (errors === _errs3 && typeof data0 == "number") {
            if (data0 > 9007199254740991 || isNaN(data0))
              return validate95.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
            if (data0 < 0 || isNaN(data0))
              return validate95.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
          }
        }
      }
    } else
      return validate95.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate95.errors = vErrors, errors === 0;
}
function validate93(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.spill-allowance")
            return validate93.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.spill-allowance" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate93.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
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
                let _errs4 = errors;
                validate95(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate95.errors : vErrors.concat(validate95.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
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
var check17 = validate98;
function validate101(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.bytes === void 0 && (missing0 = "bytes"))
        return validate101.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "bytes") {
            return validate101.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.bytes !== void 0) {
          let data0 = data.bytes, _errs3 = errors;
          if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0)))
            return validate101.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
          if (errors === _errs3 && typeof data0 == "number") {
            if (data0 > 9007199254740991 || isNaN(data0))
              return validate101.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
            if (data0 < 0 || isNaN(data0))
              return validate101.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
          }
        }
      }
    } else
      return validate101.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate101.errors = vErrors, errors === 0;
}
function validate99(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.memory-allowance")
            return validate99.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.memory-allowance" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate99.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate99.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate101(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate101.errors : vErrors.concat(validate101.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate99.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate99.errors = vErrors, errors === 0;
}
function validate98(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate99(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate99.errors : vErrors.concat(validate99.errors), errors = vErrors.length), validate98.errors = vErrors, errors === 0;
}
var check18 = validate104;
function validate107(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.bytes === void 0 && (missing0 = "bytes"))
        return validate107.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "bytes") {
            return validate107.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.bytes !== void 0) {
          let data0 = data.bytes, _errs3 = errors;
          if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0)))
            return validate107.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
          if (errors === _errs3 && typeof data0 == "number") {
            if (data0 > 9007199254740991 || isNaN(data0))
              return validate107.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
            if (data0 < 0 || isNaN(data0))
              return validate107.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
          }
        }
      }
    } else
      return validate107.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate107.errors = vErrors, errors === 0;
}
function validate105(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.whole-files-allowance")
            return validate105.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.whole-files-allowance" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate105.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate105.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate107(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate107.errors : vErrors.concat(validate107.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate105.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate105.errors = vErrors, errors === 0;
}
function validate104(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate105(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate105.errors : vErrors.concat(validate105.errors), errors = vErrors.length), validate104.errors = vErrors, errors === 0;
}
var check19 = validate110;
function validate111(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.cpu-profile")
            return validate111.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.cpu-profile" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate111.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate111.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.seconds === void 0 && (missing0 = "seconds"))
                      return validate111.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.cpu-profile/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (key0 !== "seconds") {
                          return validate111.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.cpu-profile/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors && data3.seconds !== void 0 && typeof data3.seconds != "number")
                        return validate111.errors = [{ instancePath: instancePath + "/data/seconds", schemaPath: "#/components/schemas/thread.cpu-profile/properties/seconds/type", keyword: "type", params: { type: "number" } }], !1;
                    }
                  } else
                    return validate111.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.cpu-profile/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate111.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate111.errors = vErrors, errors === 0;
}
function validate110(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate111(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate111.errors : vErrors.concat(validate111.errors), errors = vErrors.length), validate110.errors = vErrors, errors === 0;
}
var check20 = validate114;
function validate115(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.destroy-all")
            return validate115.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.destroy-all" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate115.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate115.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                    for (let key0 in data3) {
                      return validate115.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.destroy-all/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  else
                    return validate115.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.destroy-all/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate115.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate115.errors = vErrors, errors === 0;
}
function validate114(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate115(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate115.errors : vErrors.concat(validate115.errors), errors = vErrors.length), validate114.errors = vErrors, errors === 0;
}
var check21 = validate118;
function validate119(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate119.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.fragment-done")
            return validate119.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.fragment-done" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate119.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2))
                  for (let key0 in data2) {
                    return validate119.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.fragment-done/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                    break;
                  }
                else
                  return validate119.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.fragment-done/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate119.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate119.errors = vErrors, errors === 0;
}
function validate118(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate119(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate119.errors : vErrors.concat(validate119.errors), errors = vErrors.length), validate118.errors = vErrors, errors === 0;
}
var check22 = validate122;
function validate123(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate123.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.result")
            return validate123.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.result" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate123.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  let missing1;
                  if (data2.result === void 0 && (missing1 = "result"))
                    return validate123.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.result/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs7 = errors;
                    for (let key0 in data2)
                      if (!(key0 === "result" || key0 === "openingLink")) {
                        return validate123.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.result/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                        break;
                      }
                    if (_errs7 === errors && data2.openingLink !== void 0 && typeof data2.openingLink != "string")
                      return validate123.errors = [{ instancePath: instancePath + "/data/openingLink", schemaPath: "#/components/schemas/thread.result/properties/openingLink/type", keyword: "type", params: { type: "string" } }], !1;
                  }
                } else
                  return validate123.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.result/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate123.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate123.errors = vErrors, errors === 0;
}
function validate122(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate123(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate123.errors : vErrors.concat(validate123.errors), errors = vErrors.length), validate122.errors = vErrors, errors === 0;
}
var check23 = validate126;
function validate127(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate127.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.error")
            return validate127.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.error" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate127.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  let missing1;
                  if (data2.error === void 0 && (missing1 = "error"))
                    return validate127.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.error/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs7 = errors;
                    for (let key0 in data2)
                      if (!(key0 === "error" || key0 === "code" || key0 === "isStated" || key0 === "openingLink")) {
                        return validate127.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.error/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                        break;
                      }
                    if (_errs7 === errors) {
                      if (data2.error !== void 0) {
                        let _errs8 = errors;
                        if (typeof data2.error != "string")
                          return validate127.errors = [{ instancePath: instancePath + "/data/error", schemaPath: "#/components/schemas/thread.error/properties/error/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid3 = _errs8 === errors;
                      } else
                        var valid3 = !0;
                      if (valid3) {
                        if (data2.code !== void 0) {
                          let _errs10 = errors;
                          if (typeof data2.code != "string")
                            return validate127.errors = [{ instancePath: instancePath + "/data/code", schemaPath: "#/components/schemas/thread.error/properties/code/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs10 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3) {
                          if (data2.isStated !== void 0) {
                            let _errs12 = errors;
                            if (data2.isStated !== !0)
                              return validate127.errors = [{ instancePath: instancePath + "/data/isStated", schemaPath: "#/components/schemas/thread.error/properties/isStated/const", keyword: "const", params: { allowedValue: !0 } }], !1;
                            var valid3 = _errs12 === errors;
                          } else
                            var valid3 = !0;
                          if (valid3)
                            if (data2.openingLink !== void 0) {
                              let _errs13 = errors;
                              if (typeof data2.openingLink != "string")
                                return validate127.errors = [{ instancePath: instancePath + "/data/openingLink", schemaPath: "#/components/schemas/thread.error/properties/openingLink/type", keyword: "type", params: { type: "string" } }], !1;
                              var valid3 = _errs13 === errors;
                            } else
                              var valid3 = !0;
                        }
                      }
                    }
                  }
                } else
                  return validate127.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.error/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate127.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate127.errors = vErrors, errors === 0;
}
function validate126(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate127(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate127.errors : vErrors.concat(validate127.errors), errors = vErrors.length), validate126.errors = vErrors, errors === 0;
}
var check24 = validate130;
function validate133(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.pieceIndex === void 0 && (missing0 = "pieceIndex") || data.buffer === void 0 && (missing0 = "buffer") || data.offset === void 0 && (missing0 = "offset") || data.length === void 0 && (missing0 = "length"))
        return validate133.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "pieceIndex" || key0 === "buffer" || key0 === "offset" || key0 === "length")) {
            return validate133.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.pieceIndex !== void 0) {
            let data0 = data.pieceIndex, _errs2 = errors, _errs3 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0)))
              return validate133.errors = [{ instancePath: instancePath + "/pieceIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs3 && typeof data0 == "number") {
              if (data0 > 9007199254740991 || isNaN(data0))
                return validate133.errors = [{ instancePath: instancePath + "/pieceIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
              if (data0 < 0 || isNaN(data0))
                return validate133.errors = [{ instancePath: instancePath + "/pieceIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
            }
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.buffer !== void 0) {
              let data1 = data.buffer, _errs5 = errors;
              if (!(data1 && typeof data1 == "object" && !Array.isArray(data1)))
                return validate133.errors = [{ instancePath: instancePath + "/buffer", schemaPath: "#/properties/buffer/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.offset !== void 0) {
                let data2 = data.offset, _errs7 = errors, _errs8 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                  return validate133.errors = [{ instancePath: instancePath + "/offset", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                if (errors === _errs8 && typeof data2 == "number") {
                  if (data2 > 9007199254740991 || isNaN(data2))
                    return validate133.errors = [{ instancePath: instancePath + "/offset", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                  if (data2 < 0 || isNaN(data2))
                    return validate133.errors = [{ instancePath: instancePath + "/offset", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                }
                var valid0 = _errs7 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.length !== void 0) {
                  let data3 = data.length, _errs10 = errors;
                  if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                    return validate133.errors = [{ instancePath: instancePath + "/length", schemaPath: "#/properties/length/type", keyword: "type", params: { type: "integer" } }], !1;
                  if (errors === _errs10 && typeof data3 == "number") {
                    if (data3 > 9007199254740991 || isNaN(data3))
                      return validate133.errors = [{ instancePath: instancePath + "/length", schemaPath: "#/properties/length/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                    if (data3 < 1 || isNaN(data3))
                      return validate133.errors = [{ instancePath: instancePath + "/length", schemaPath: "#/properties/length/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                  }
                  var valid0 = _errs10 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate133.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate133.errors = vErrors, errors === 0;
}
function validate131(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate131.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.fragment")
            return validate131.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.fragment" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate131.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              validate133(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate133.errors : vErrors.concat(validate133.errors), errors = vErrors.length);
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate131.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate131.errors = vErrors, errors === 0;
}
function validate130(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate131(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate131.errors : vErrors.concat(validate131.errors), errors = vErrors.length), validate130.errors = vErrors, errors === 0;
}
var check25 = validate136;
function validate137(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate137.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.read-end")
            return validate137.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.read-end" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate137.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (data2 && typeof data2 == "object" && !Array.isArray(data2))
                  for (let key0 in data2) {
                    return validate137.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.read-end/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                    break;
                  }
                else
                  return validate137.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.read-end/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate137.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate137.errors = vErrors, errors === 0;
}
function validate136(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate137(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate137.errors : vErrors.concat(validate137.errors), errors = vErrors.length), validate136.errors = vErrors, errors === 0;
}
var check26 = validate140;
function validate141(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.log")
            return validate141.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.log" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate141.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate141.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.level === void 0 && (missing0 = "level") || data3.message === void 0 && (missing0 = "message"))
                      return validate141.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.log/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "level" || key0 === "message")) {
                          return validate141.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.log/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.level !== void 0) {
                          let _errs8 = errors;
                          if (typeof data3.level != "string")
                            return validate141.errors = [{ instancePath: instancePath + "/data/level", schemaPath: "#/components/schemas/thread.log/properties/level/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3)
                          if (data3.message !== void 0) {
                            let _errs10 = errors;
                            if (typeof data3.message != "string")
                              return validate141.errors = [{ instancePath: instancePath + "/data/message", schemaPath: "#/components/schemas/thread.log/properties/message/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                      }
                    }
                  } else
                    return validate141.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.log/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate141.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate141.errors = vErrors, errors === 0;
}
function validate140(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate141(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate141.errors : vErrors.concat(validate141.errors), errors = vErrors.length), validate140.errors = vErrors, errors === 0;
}
var check27 = validate144;
function validate145(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.wait-trace")
            return validate145.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.wait-trace" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate145.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate145.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors, _errs6 = errors, valid3 = !0, _errs7 = errors;
                if (errors === _errs7)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.record === void 0 && (missing0 = "record")) {
                      let err0 = {};
                      vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
                    }
                  } else {
                    let err1 = {};
                    vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
                  }
                var _valid0 = _errs7 === errors;
                errors = _errs6, vErrors !== null && (_errs6 ? vErrors.length = _errs6 : vErrors = null);
                let ifClause0;
                if (_valid0) {
                  let _errs9 = errors;
                  if (errors === _errs9)
                    if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                      let missing1;
                      if (data3.record === void 0 && (missing1 = "record"))
                        return validate145.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.wait-trace/then/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                      {
                        let _errs11 = errors;
                        for (let key0 in data3)
                          if (key0 !== "record") {
                            return validate145.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.wait-trace/then/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                            break;
                          }
                        if (_errs11 === errors && data3.record !== void 0) {
                          let data4 = data3.record;
                          if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)))
                            return validate145.errors = [{ instancePath: instancePath + "/data/record", schemaPath: "#/components/schemas/thread.wait-trace/then/properties/record/type", keyword: "type", params: { type: "object" } }], !1;
                        }
                      }
                    } else
                      return validate145.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.wait-trace/then/type", keyword: "type", params: { type: "object" } }], !1;
                  var _valid0 = _errs9 === errors;
                  valid3 = _valid0, ifClause0 = "then";
                } else {
                  let _errs14 = errors;
                  if (errors === _errs14)
                    if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                      let missing2;
                      if (data3.version === void 0 && (missing2 = "version") || data3.clock === void 0 && (missing2 = "clock") || data3.sourceKey === void 0 && (missing2 = "sourceKey") || data3.process === void 0 && (missing2 = "process") || data3.phase === void 0 && (missing2 = "phase") || data3.at === void 0 && (missing2 = "at"))
                        return validate145.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.wait-trace/else/required", keyword: "required", params: { missingProperty: missing2 } }], !1;
                      if (data3.version !== void 0) {
                        let _errs17 = errors;
                        if (data3.version !== 1)
                          return validate145.errors = [{ instancePath: instancePath + "/data/version", schemaPath: "#/components/schemas/thread.wait-trace/else/properties/version/const", keyword: "const", params: { allowedValue: 1 } }], !1;
                        var valid5 = _errs17 === errors;
                      } else
                        var valid5 = !0;
                      if (valid5) {
                        if (data3.clock !== void 0) {
                          let _errs18 = errors;
                          if (typeof data3.clock != "string")
                            return validate145.errors = [{ instancePath: instancePath + "/data/clock", schemaPath: "#/components/schemas/thread.wait-trace/else/properties/clock/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid5 = _errs18 === errors;
                        } else
                          var valid5 = !0;
                        if (valid5) {
                          if (data3.sourceKey !== void 0) {
                            let _errs20 = errors;
                            if (typeof data3.sourceKey != "string")
                              return validate145.errors = [{ instancePath: instancePath + "/data/sourceKey", schemaPath: "#/components/schemas/thread.wait-trace/else/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid5 = _errs20 === errors;
                          } else
                            var valid5 = !0;
                          if (valid5) {
                            if (data3.process !== void 0) {
                              let _errs22 = errors;
                              if (typeof data3.process != "string")
                                return validate145.errors = [{ instancePath: instancePath + "/data/process", schemaPath: "#/components/schemas/thread.wait-trace/else/properties/process/type", keyword: "type", params: { type: "string" } }], !1;
                              var valid5 = _errs22 === errors;
                            } else
                              var valid5 = !0;
                            if (valid5) {
                              if (data3.phase !== void 0) {
                                let _errs24 = errors;
                                if (typeof data3.phase != "string")
                                  return validate145.errors = [{ instancePath: instancePath + "/data/phase", schemaPath: "#/components/schemas/thread.wait-trace/else/properties/phase/type", keyword: "type", params: { type: "string" } }], !1;
                                var valid5 = _errs24 === errors;
                              } else
                                var valid5 = !0;
                              if (valid5) {
                                if (data3.at !== void 0) {
                                  let _errs26 = errors;
                                  if (typeof data3.at != "number")
                                    return validate145.errors = [{ instancePath: instancePath + "/data/at", schemaPath: "#/components/schemas/thread.wait-trace/else/properties/at/type", keyword: "type", params: { type: "number" } }], !1;
                                  var valid5 = _errs26 === errors;
                                } else
                                  var valid5 = !0;
                                if (valid5)
                                  if (data3.record !== void 0) {
                                    var valid5 = !1;
                                    return validate145.errors = [{ instancePath: instancePath + "/data/record", schemaPath: "#/components/schemas/thread.wait-trace/else/properties/record/false schema", keyword: "false schema", params: {} }], !1;
                                  } else
                                    var valid5 = !0;
                              }
                            }
                          }
                        }
                      }
                    } else
                      return validate145.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.wait-trace/else/type", keyword: "type", params: { type: "object" } }], !1;
                  var _valid0 = _errs14 === errors;
                  valid3 = _valid0, ifClause0 = "else";
                }
                if (!valid3) {
                  let err2 = { instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.wait-trace/if", keyword: "if", params: { failingKeyword: ifClause0 } };
                  return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate145.errors = vErrors, !1;
                }
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate145.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate145.errors = vErrors, errors === 0;
}
function validate144(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate145(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate145.errors : vErrors.concat(validate145.errors), errors = vErrors.length), validate144.errors = vErrors, errors === 0;
}
var check28 = validate148;
var schema122 = { type: "object", additionalProperties: !1, required: ["sourceKey", "fileIndexes", "reason"], properties: { sourceKey: { type: "string" }, fileIndexes: { type: "array", items: { $ref: "#/components/schemas/whole" } }, reason: { enum: ["verified", "withdrawn"] }, arrived: { type: "array", items: { type: "object", additionalProperties: !1, required: ["fileIndex", "start", "end"], properties: { fileIndex: { $ref: "#/components/schemas/whole" }, start: { $ref: "#/components/schemas/whole" }, end: { $ref: "#/components/schemas/whole", description: "Inclusive." } } } } } };
function validate151(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndexes === void 0 && (missing0 = "fileIndexes") || data.reason === void 0 && (missing0 = "reason"))
        return validate151.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndexes" || key0 === "reason" || key0 === "arrived")) {
            return validate151.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate151.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.fileIndexes !== void 0) {
              let data1 = data.fileIndexes, _errs4 = errors;
              if (errors === _errs4)
                if (Array.isArray(data1)) {
                  var valid1 = !0;
                  let len0 = data1.length;
                  for (let i0 = 0; i0 < len0; i0++) {
                    let data2 = data1[i0], _errs6 = errors, _errs7 = errors;
                    if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                      return validate151.errors = [{ instancePath: instancePath + "/fileIndexes/" + i0, schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                    if (errors === _errs7 && typeof data2 == "number") {
                      if (data2 > 9007199254740991 || isNaN(data2))
                        return validate151.errors = [{ instancePath: instancePath + "/fileIndexes/" + i0, schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                      if (data2 < 0 || isNaN(data2))
                        return validate151.errors = [{ instancePath: instancePath + "/fileIndexes/" + i0, schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                    }
                    var valid1 = _errs6 === errors;
                    if (!valid1)
                      break;
                  }
                } else
                  return validate151.errors = [{ instancePath: instancePath + "/fileIndexes", schemaPath: "#/properties/fileIndexes/type", keyword: "type", params: { type: "array" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.reason !== void 0) {
                let data3 = data.reason, _errs9 = errors;
                if (!(data3 === "verified" || data3 === "withdrawn"))
                  return validate151.errors = [{ instancePath: instancePath + "/reason", schemaPath: "#/properties/reason/enum", keyword: "enum", params: { allowedValues: schema122.properties.reason.enum } }], !1;
                var valid0 = _errs9 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.arrived !== void 0) {
                  let data4 = data.arrived, _errs10 = errors;
                  if (errors === _errs10)
                    if (Array.isArray(data4)) {
                      var valid3 = !0;
                      let len1 = data4.length;
                      for (let i1 = 0; i1 < len1; i1++) {
                        let data5 = data4[i1], _errs12 = errors;
                        if (errors === _errs12)
                          if (data5 && typeof data5 == "object" && !Array.isArray(data5)) {
                            let missing1;
                            if (data5.fileIndex === void 0 && (missing1 = "fileIndex") || data5.start === void 0 && (missing1 = "start") || data5.end === void 0 && (missing1 = "end"))
                              return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1, schemaPath: "#/properties/arrived/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                            {
                              let _errs14 = errors;
                              for (let key1 in data5)
                                if (!(key1 === "fileIndex" || key1 === "start" || key1 === "end")) {
                                  return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1, schemaPath: "#/properties/arrived/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                  break;
                                }
                              if (_errs14 === errors) {
                                if (data5.fileIndex !== void 0) {
                                  let data6 = data5.fileIndex, _errs15 = errors, _errs16 = errors;
                                  if (!(typeof data6 == "number" && !(data6 % 1) && !isNaN(data6)))
                                    return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                  if (errors === _errs16 && typeof data6 == "number") {
                                    if (data6 > 9007199254740991 || isNaN(data6))
                                      return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                    if (data6 < 0 || isNaN(data6))
                                      return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  }
                                  var valid4 = _errs15 === errors;
                                } else
                                  var valid4 = !0;
                                if (valid4) {
                                  if (data5.start !== void 0) {
                                    let data7 = data5.start, _errs18 = errors, _errs19 = errors;
                                    if (!(typeof data7 == "number" && !(data7 % 1) && !isNaN(data7)))
                                      return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/start", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                    if (errors === _errs19 && typeof data7 == "number") {
                                      if (data7 > 9007199254740991 || isNaN(data7))
                                        return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/start", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                      if (data7 < 0 || isNaN(data7))
                                        return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/start", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                    }
                                    var valid4 = _errs18 === errors;
                                  } else
                                    var valid4 = !0;
                                  if (valid4)
                                    if (data5.end !== void 0) {
                                      let data8 = data5.end, _errs21 = errors, _errs22 = errors;
                                      if (!(typeof data8 == "number" && !(data8 % 1) && !isNaN(data8)))
                                        return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/end", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                      if (errors === _errs22 && typeof data8 == "number") {
                                        if (data8 > 9007199254740991 || isNaN(data8))
                                          return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/end", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                        if (data8 < 0 || isNaN(data8))
                                          return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1 + "/end", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                      }
                                      var valid4 = _errs21 === errors;
                                    } else
                                      var valid4 = !0;
                                }
                              }
                            }
                          } else
                            return validate151.errors = [{ instancePath: instancePath + "/arrived/" + i1, schemaPath: "#/properties/arrived/items/type", keyword: "type", params: { type: "object" } }], !1;
                        var valid3 = _errs12 === errors;
                        if (!valid3)
                          break;
                      }
                    } else
                      return validate151.errors = [{ instancePath: instancePath + "/arrived", schemaPath: "#/properties/arrived/type", keyword: "type", params: { type: "array" } }], !1;
                  var valid0 = _errs10 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate151.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate151.errors = vErrors, errors === 0;
}
function validate149(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.pieces-changed")
            return validate149.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.pieces-changed" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate149.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate149.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate151(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate151.errors : vErrors.concat(validate151.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate149.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate149.errors = vErrors, errors === 0;
}
function validate148(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate149(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate149.errors : vErrors.concat(validate149.errors), errors = vErrors.length), validate148.errors = vErrors, errors === 0;
}
var check29 = validate154;
function validate155(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.source-forgotten")
            return validate155.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.source-forgotten" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate155.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate155.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.sourceKey === void 0 && (missing0 = "sourceKey"))
                      return validate155.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.source-forgotten/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (key0 !== "sourceKey") {
                          return validate155.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.source-forgotten/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors && data3.sourceKey !== void 0 && typeof data3.sourceKey != "string")
                        return validate155.errors = [{ instancePath: instancePath + "/data/sourceKey", schemaPath: "#/components/schemas/thread.source-forgotten/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
                    }
                  } else
                    return validate155.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.source-forgotten/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate155.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate155.errors = vErrors, errors === 0;
}
function validate154(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate155(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate155.errors : vErrors.concat(validate155.errors), errors = vErrors.length), validate154.errors = vErrors, errors === 0;
}
var check30 = validate158;
function validate161(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceKey === void 0 && (missing0 = "sourceKey") || data.fileIndex === void 0 && (missing0 = "fileIndex"))
        return validate161.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "sourceKey" || key0 === "fileIndex")) {
            return validate161.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceKey !== void 0) {
            let _errs2 = errors;
            if (typeof data.sourceKey != "string")
              return validate161.errors = [{ instancePath: instancePath + "/sourceKey", schemaPath: "#/properties/sourceKey/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.fileIndex !== void 0) {
              let data1 = data.fileIndex, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate161.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate161.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate161.errors = [{ instancePath: instancePath + "/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate161.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate161.errors = vErrors, errors === 0;
}
function validate159(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.file-complete")
            return validate159.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.file-complete" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate159.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate159.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let _errs4 = errors;
                validate161(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate161.errors : vErrors.concat(validate161.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate159.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate159.errors = vErrors, errors === 0;
}
function validate158(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate159(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate159.errors : vErrors.concat(validate159.errors), errors = vErrors.length), validate158.errors = vErrors, errors === 0;
}
var check31 = validate164;
function validate165(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.holdings-changed")
            return validate165.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.holdings-changed" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate165.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate165.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                    for (let key0 in data3) {
                      return validate165.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.holdings-changed/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  else
                    return validate165.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/thread.holdings-changed/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate165.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate165.errors = vErrors, errors === 0;
}
function validate164(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate165(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate165.errors : vErrors.concat(validate165.errors), errors = vErrors.length), validate164.errors = vErrors, errors === 0;
}
var check32 = validate168;
var schema139 = { type: "array", description: "The message of TinyBase's synchronizer: request id, message, body.", minItems: 3, items: [{ type: ["string", "null"] }, { type: "integer" }, !0], additionalItems: !1 };
function validate169(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.subject === void 0 && (missing0 = "subject"))
          return validate169.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.thread.sync")
            return validate169.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.thread.sync" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.causationid !== void 0) {
            var valid1 = !1;
            return validate169.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data2 = data.data, _errs4 = errors;
              if (errors === errors)
                if (Array.isArray(data2)) {
                  if (data2.length < 3)
                    return validate169.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/minItems", keyword: "minItems", params: { limit: 3 } }], !1;
                  if (data2.length <= 3) {
                    let len1 = data2.length;
                    if (len1 > 0) {
                      let data3 = data2[0], _errs7 = errors;
                      if (typeof data3 != "string" && data3 !== null)
                        return validate169.errors = [{ instancePath: instancePath + "/data/0", schemaPath: "#/components/schemas/sync/items/0/type", keyword: "type", params: { type: schema139.items[0].type } }], !1;
                      var valid3 = _errs7 === errors;
                    }
                    if (valid3 && len1 > 1) {
                      let data4 = data2[1], _errs9 = errors;
                      if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4)))
                        return validate169.errors = [{ instancePath: instancePath + "/data/1", schemaPath: "#/components/schemas/sync/items/1/type", keyword: "type", params: { type: "integer" } }], !1;
                      var valid3 = _errs9 === errors;
                    }
                  } else
                    return validate169.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/additionalItems", keyword: "additionalItems", params: { limit: 3 } }], !1;
                } else
                  return validate169.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/sync/type", keyword: "type", params: { type: "array" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate169.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate169.errors = vErrors, errors === 0;
}
function validate168(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate169(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate169.errors : vErrors.concat(validate169.errors), errors = vErrors.length), validate168.errors = vErrors, errors === 0;
}
var check33 = validate172;
function validate173(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.cache.get")
            return validate173.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.cache.get" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate173.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate173.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.key === void 0 && (missing0 = "key") || data3.now === void 0 && (missing0 = "now"))
                      return validate173.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.get/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "key" || key0 === "now")) {
                          return validate173.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.get/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.key !== void 0) {
                          let data4 = data3.key, _errs8 = errors;
                          if (errors === _errs8)
                            if (typeof data4 == "string") {
                              if (func2(data4) < 1)
                                return validate173.errors = [{ instancePath: instancePath + "/data/key", schemaPath: "#/components/schemas/cache.get/properties/key/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                            } else
                              return validate173.errors = [{ instancePath: instancePath + "/data/key", schemaPath: "#/components/schemas/cache.get/properties/key/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3)
                          if (data3.now !== void 0) {
                            let data5 = data3.now, _errs10 = errors;
                            if (errors === _errs10)
                              if (typeof data5 == "number") {
                                if (data5 > 17976931348623157e292 || isNaN(data5))
                                  return validate173.errors = [{ instancePath: instancePath + "/data/now", schemaPath: "#/components/schemas/cache.get/properties/now/maximum", keyword: "maximum", params: { comparison: "<=", limit: 17976931348623157e292 } }], !1;
                                if (data5 < -17976931348623157e292 || isNaN(data5))
                                  return validate173.errors = [{ instancePath: instancePath + "/data/now", schemaPath: "#/components/schemas/cache.get/properties/now/minimum", keyword: "minimum", params: { comparison: ">=", limit: -17976931348623157e292 } }], !1;
                              } else
                                return validate173.errors = [{ instancePath: instancePath + "/data/now", schemaPath: "#/components/schemas/cache.get/properties/now/type", keyword: "type", params: { type: "number" } }], !1;
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                      }
                    }
                  } else
                    return validate173.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.get/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate173.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate173.errors = vErrors, errors === 0;
}
function validate172(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate173(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate173.errors : vErrors.concat(validate173.errors), errors = vErrors.length), validate172.errors = vErrors, errors === 0;
}
var check34 = validate176;
function validate177(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.cache.set")
            return validate177.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.cache.set" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate177.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate177.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
                    let missing0;
                    if (data3.key === void 0 && (missing0 = "key") || data3.value === void 0 && (missing0 = "value") || data3.ttlMs === void 0 && (missing0 = "ttlMs") || data3.now === void 0 && (missing0 = "now"))
                      return validate177.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.set/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
                    {
                      let _errs7 = errors;
                      for (let key0 in data3)
                        if (!(key0 === "key" || key0 === "value" || key0 === "ttlMs" || key0 === "now")) {
                          return validate177.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.set/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                          break;
                        }
                      if (_errs7 === errors) {
                        if (data3.key !== void 0) {
                          let data4 = data3.key, _errs8 = errors;
                          if (errors === _errs8)
                            if (typeof data4 == "string") {
                              if (func2(data4) < 1)
                                return validate177.errors = [{ instancePath: instancePath + "/data/key", schemaPath: "#/components/schemas/cache.set/properties/key/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
                            } else
                              return validate177.errors = [{ instancePath: instancePath + "/data/key", schemaPath: "#/components/schemas/cache.set/properties/key/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid3 = _errs8 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3) {
                          if (data3.ttlMs !== void 0) {
                            let data5 = data3.ttlMs, _errs10 = errors;
                            if (errors === _errs10)
                              if (typeof data5 == "number") {
                                if (data5 > 17976931348623157e292 || isNaN(data5))
                                  return validate177.errors = [{ instancePath: instancePath + "/data/ttlMs", schemaPath: "#/components/schemas/cache.set/properties/ttlMs/maximum", keyword: "maximum", params: { comparison: "<=", limit: 17976931348623157e292 } }], !1;
                                if (data5 < -17976931348623157e292 || isNaN(data5))
                                  return validate177.errors = [{ instancePath: instancePath + "/data/ttlMs", schemaPath: "#/components/schemas/cache.set/properties/ttlMs/minimum", keyword: "minimum", params: { comparison: ">=", limit: -17976931348623157e292 } }], !1;
                              } else
                                return validate177.errors = [{ instancePath: instancePath + "/data/ttlMs", schemaPath: "#/components/schemas/cache.set/properties/ttlMs/type", keyword: "type", params: { type: "number" } }], !1;
                            var valid3 = _errs10 === errors;
                          } else
                            var valid3 = !0;
                          if (valid3)
                            if (data3.now !== void 0) {
                              let data6 = data3.now, _errs12 = errors;
                              if (errors === _errs12)
                                if (typeof data6 == "number") {
                                  if (data6 > 17976931348623157e292 || isNaN(data6))
                                    return validate177.errors = [{ instancePath: instancePath + "/data/now", schemaPath: "#/components/schemas/cache.set/properties/now/maximum", keyword: "maximum", params: { comparison: "<=", limit: 17976931348623157e292 } }], !1;
                                  if (data6 < -17976931348623157e292 || isNaN(data6))
                                    return validate177.errors = [{ instancePath: instancePath + "/data/now", schemaPath: "#/components/schemas/cache.set/properties/now/minimum", keyword: "minimum", params: { comparison: ">=", limit: -17976931348623157e292 } }], !1;
                                } else
                                  return validate177.errors = [{ instancePath: instancePath + "/data/now", schemaPath: "#/components/schemas/cache.set/properties/now/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid3 = _errs12 === errors;
                            } else
                              var valid3 = !0;
                        }
                      }
                    }
                  } else
                    return validate177.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.set/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate177.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate177.errors = vErrors, errors === 0;
}
function validate176(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate177(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate177.errors : vErrors.concat(validate177.errors), errors = vErrors.length), validate176.errors = vErrors, errors === 0;
}
var check35 = validate180;
function validate181(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.cache.close")
            return validate181.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.cache.close" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate181.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1) {
            if (data.causationid !== void 0) {
              var valid1 = !1;
              return validate181.errors = [{ instancePath: instancePath + "/causationid", schemaPath: "#/allOf/1/properties/causationid/false schema", keyword: "false schema", params: {} }], !1;
            } else
              var valid1 = !0;
            if (valid1)
              if (data.data !== void 0) {
                let data3 = data.data, _errs4 = errors;
                if (errors === errors)
                  if (data3 && typeof data3 == "object" && !Array.isArray(data3))
                    for (let key0 in data3) {
                      return validate181.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.close/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
                      break;
                    }
                  else
                    return validate181.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/cache.close/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
              } else
                var valid1 = !0;
          }
        }
      } else
        return validate181.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate181.errors = vErrors, errors === 0;
}
function validate180(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate181(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate181.errors : vErrors.concat(validate181.errors), errors = vErrors.length), validate180.errors = vErrors, errors === 0;
}
var check36 = validate184;
function validate187(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs1 = errors, _errs2 = errors;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    let missing0;
    if (data.result === void 0 && (missing0 = "result") || data.error === void 0 && (missing0 = "error")) {
      let err0 = {};
      vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
    }
  }
  var valid0 = _errs2 === errors;
  if (valid0)
    return validate187.errors = [{ instancePath, schemaPath: "#/not", keyword: "not", params: {} }], !1;
  if (errors = _errs1, vErrors !== null && (_errs1 ? vErrors.length = _errs1 : vErrors = null), errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let _errs3 = errors;
      for (let key0 in data)
        if (!(key0 === "result" || key0 === "error")) {
          return validate187.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
          break;
        }
      if (_errs3 === errors && data.error !== void 0) {
        let data0 = data.error;
        if (errors === errors)
          if (typeof data0 == "string") {
            if (func2(data0) > 256)
              return validate187.errors = [{ instancePath: instancePath + "/error", schemaPath: "#/components/schemas/name/maxLength", keyword: "maxLength", params: { limit: 256 } }], !1;
            if (func2(data0) < 1)
              return validate187.errors = [{ instancePath: instancePath + "/error", schemaPath: "#/components/schemas/name/minLength", keyword: "minLength", params: { limit: 1 } }], !1;
          } else
            return validate187.errors = [{ instancePath: instancePath + "/error", schemaPath: "#/components/schemas/name/type", keyword: "type", params: { type: "string" } }], !1;
      }
    } else
      return validate187.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate187.errors = vErrors, errors === 0;
}
function validate185(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors;
  validate13(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate13.errors : vErrors.concat(validate13.errors), errors = vErrors.length);
  var valid0 = _errs0 === errors;
  if (valid0) {
    let _errs1 = errors;
    if (errors === _errs1)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.causationid === void 0 && (missing0 = "causationid"))
          return validate185.errors = [{ instancePath, schemaPath: "#/allOf/1/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        if (data.type !== void 0) {
          let _errs3 = errors;
          if (data.type !== "courses.webauth.cache.result")
            return validate185.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/allOf/1/properties/type/const", keyword: "const", params: { allowedValue: "courses.webauth.cache.result" } }], !1;
          var valid1 = _errs3 === errors;
        } else
          var valid1 = !0;
        if (valid1) {
          if (data.subject !== void 0) {
            var valid1 = !1;
            return validate185.errors = [{ instancePath: instancePath + "/subject", schemaPath: "#/allOf/1/properties/subject/false schema", keyword: "false schema", params: {} }], !1;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              validate187(data.data, { instancePath: instancePath + "/data", parentData: data, parentDataProperty: "data", rootData }) || (vErrors = vErrors === null ? validate187.errors : vErrors.concat(validate187.errors), errors = vErrors.length);
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      } else
        return validate185.errors = [{ instancePath, schemaPath: "#/allOf/1/type", keyword: "type", params: { type: "object" } }], !1;
    var valid0 = _errs1 === errors;
  }
  return validate185.errors = vErrors, errors === 0;
}
function validate184(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate185(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate185.errors : vErrors.concat(validate185.errors), errors = vErrors.length), validate184.errors = vErrors, errors === 0;
}
var check37 = validate190;
var schema155 = { type: "object", description: "A .torrent file that is opened: a File, its bytes as a Uint8Array and what the page read in it.", additionalProperties: !1, required: ["file", "torrentBytes", "meta", "startedAt", "currentTime", "fileIndex"], properties: { file: { type: "object" }, torrentBytes: { type: "object" }, meta: { type: "object" }, startedAt: { type: "number" }, currentTime: { type: ["number", "null"] }, fileIndex: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 } } };
function validate191(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate191.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate191.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "TORRENT:FILE_DETAILS_READY")
              return validate191.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "TORRENT:FILE_DETAILS_READY" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === errors)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.file === void 0 && (missing1 = "file") || data1.torrentBytes === void 0 && (missing1 = "torrentBytes") || data1.meta === void 0 && (missing1 = "meta") || data1.startedAt === void 0 && (missing1 = "startedAt") || data1.currentTime === void 0 && (missing1 = "currentTime") || data1.fileIndex === void 0 && (missing1 = "fileIndex"))
                    return validate191.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/page.openedFile/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "file" || key1 === "torrentBytes" || key1 === "meta" || key1 === "startedAt" || key1 === "currentTime" || key1 === "fileIndex")) {
                        return validate191.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/page.openedFile/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.file !== void 0) {
                        let data2 = data1.file, _errs7 = errors;
                        if (!(data2 && typeof data2 == "object" && !Array.isArray(data2)))
                          return validate191.errors = [{ instancePath: instancePath + "/data/file", schemaPath: "#/components/schemas/page.openedFile/properties/file/type", keyword: "type", params: { type: "object" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.torrentBytes !== void 0) {
                          let data3 = data1.torrentBytes, _errs9 = errors;
                          if (!(data3 && typeof data3 == "object" && !Array.isArray(data3)))
                            return validate191.errors = [{ instancePath: instancePath + "/data/torrentBytes", schemaPath: "#/components/schemas/page.openedFile/properties/torrentBytes/type", keyword: "type", params: { type: "object" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.meta !== void 0) {
                            let data4 = data1.meta, _errs11 = errors;
                            if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)))
                              return validate191.errors = [{ instancePath: instancePath + "/data/meta", schemaPath: "#/components/schemas/page.openedFile/properties/meta/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2) {
                            if (data1.startedAt !== void 0) {
                              let _errs13 = errors;
                              if (typeof data1.startedAt != "number")
                                return validate191.errors = [{ instancePath: instancePath + "/data/startedAt", schemaPath: "#/components/schemas/page.openedFile/properties/startedAt/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid2 = _errs13 === errors;
                            } else
                              var valid2 = !0;
                            if (valid2) {
                              if (data1.currentTime !== void 0) {
                                let data6 = data1.currentTime, _errs15 = errors;
                                if (typeof data6 != "number" && data6 !== null)
                                  return validate191.errors = [{ instancePath: instancePath + "/data/currentTime", schemaPath: "#/components/schemas/page.openedFile/properties/currentTime/type", keyword: "type", params: { type: schema155.properties.currentTime.type } }], !1;
                                var valid2 = _errs15 === errors;
                              } else
                                var valid2 = !0;
                              if (valid2)
                                if (data1.fileIndex !== void 0) {
                                  let data7 = data1.fileIndex, _errs17 = errors;
                                  if (!(typeof data7 == "number" && !(data7 % 1) && !isNaN(data7)) && data7 !== null)
                                    return validate191.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/page.openedFile/properties/fileIndex/type", keyword: "type", params: { type: schema155.properties.fileIndex.type } }], !1;
                                  if (errors === _errs17 && typeof data7 == "number") {
                                    if (data7 > 9007199254740991 || isNaN(data7))
                                      return validate191.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/page.openedFile/properties/fileIndex/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                    if (data7 < 0 || isNaN(data7))
                                      return validate191.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/page.openedFile/properties/fileIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  }
                                  var valid2 = _errs17 === errors;
                                } else
                                  var valid2 = !0;
                            }
                          }
                        }
                      }
                    }
                  }
                } else
                  return validate191.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/page.openedFile/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate191.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate191.errors = vErrors, errors === 0;
}
function validate190(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate191(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate191.errors : vErrors.concat(validate191.errors), errors = vErrors.length), validate190.errors = vErrors, errors === 0;
}
var check38 = validate193;
var schema157 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "TORRENT:MAGNET_READY" }, data: { type: "object", additionalProperties: !1, required: ["magnetUri", "currentTime", "fileIndex", "startedAt"], properties: { magnetUri: { type: "string" }, currentTime: { type: ["number", "null"] }, fileIndex: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, startedAt: { type: "number" } } } } };
function validate193(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate193.errors = [{ instancePath, schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate193.errors = [{ instancePath, schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "TORRENT:MAGNET_READY")
              return validate193.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/type/const", keyword: "const", params: { allowedValue: "TORRENT:MAGNET_READY" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.magnetUri === void 0 && (missing1 = "magnetUri") || data1.currentTime === void 0 && (missing1 = "currentTime") || data1.fileIndex === void 0 && (missing1 = "fileIndex") || data1.startedAt === void 0 && (missing1 = "startedAt"))
                    return validate193.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "magnetUri" || key1 === "currentTime" || key1 === "fileIndex" || key1 === "startedAt")) {
                        return validate193.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.magnetUri !== void 0) {
                        let _errs7 = errors;
                        if (typeof data1.magnetUri != "string")
                          return validate193.errors = [{ instancePath: instancePath + "/data/magnetUri", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/properties/magnetUri/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.currentTime !== void 0) {
                          let data3 = data1.currentTime, _errs9 = errors;
                          if (typeof data3 != "number" && data3 !== null)
                            return validate193.errors = [{ instancePath: instancePath + "/data/currentTime", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/properties/currentTime/type", keyword: "type", params: { type: schema157.properties.data.properties.currentTime.type } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.fileIndex !== void 0) {
                            let data4 = data1.fileIndex, _errs11 = errors;
                            if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4)) && data4 !== null)
                              return validate193.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/properties/fileIndex/type", keyword: "type", params: { type: schema157.properties.data.properties.fileIndex.type } }], !1;
                            if (errors === _errs11 && typeof data4 == "number") {
                              if (data4 > 9007199254740991 || isNaN(data4))
                                return validate193.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/properties/fileIndex/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                              if (data4 < 0 || isNaN(data4))
                                return validate193.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/properties/fileIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                            }
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2)
                            if (data1.startedAt !== void 0) {
                              let _errs13 = errors;
                              if (typeof data1.startedAt != "number")
                                return validate193.errors = [{ instancePath: instancePath + "/data/startedAt", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/properties/startedAt/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid2 = _errs13 === errors;
                            } else
                              var valid2 = !0;
                        }
                      }
                    }
                  }
                } else
                  return validate193.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate193.errors = [{ instancePath, schemaPath: "contract#/components/messages/TORRENT.MAGNET_READY/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate193.errors = vErrors, errors === 0;
}
var check39 = validate194;
function validate194(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate194.errors = [{ instancePath, schemaPath: "contract#/components/messages/WAITING.STEP/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate194.errors = [{ instancePath, schemaPath: "contract#/components/messages/WAITING.STEP/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "WAITING:STEP")
              return validate194.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/WAITING.STEP/payload/properties/type/const", keyword: "const", params: { allowedValue: "WAITING:STEP" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.value === void 0 && (missing1 = "value"))
                    return validate194.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/WAITING.STEP/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "value") {
                        return validate194.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/WAITING.STEP/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.value !== void 0 && typeof data1.value != "string")
                      return validate194.errors = [{ instancePath: instancePath + "/data/value", schemaPath: "contract#/components/messages/WAITING.STEP/payload/properties/data/properties/value/type", keyword: "type", params: { type: "string" } }], !1;
                  }
                } else
                  return validate194.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/WAITING.STEP/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate194.errors = [{ instancePath, schemaPath: "contract#/components/messages/WAITING.STEP/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate194.errors = vErrors, errors === 0;
}
var check40 = validate195;
function validate195(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate195.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.SHOW/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate195.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.SHOW/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "LOADING:SHOW")
              return validate195.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/LOADING.SHOW/payload/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:SHOW" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.status === void 0 && (missing1 = "status"))
                    return validate195.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.SHOW/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "status") {
                        return validate195.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.SHOW/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.status !== void 0 && typeof data1.status != "string")
                      return validate195.errors = [{ instancePath: instancePath + "/data/status", schemaPath: "contract#/components/messages/LOADING.SHOW/payload/properties/data/properties/status/type", keyword: "type", params: { type: "string" } }], !1;
                  }
                } else
                  return validate195.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.SHOW/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate195.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.SHOW/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate195.errors = vErrors, errors === 0;
}
var check41 = validate196;
function validate196(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate196.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate196.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "LOADING:SET_STATUS")
              return validate196.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:SET_STATUS" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.value === void 0 && (missing1 = "value"))
                    return validate196.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "value") {
                        return validate196.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.value !== void 0 && typeof data1.value != "string")
                      return validate196.errors = [{ instancePath: instancePath + "/data/value", schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/properties/data/properties/value/type", keyword: "type", params: { type: "string" } }], !1;
                  }
                } else
                  return validate196.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate196.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.SET_STATUS/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate196.errors = vErrors, errors === 0;
}
var check42 = validate197;
function validate198(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate198.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate198.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "LOADING:PROCESS_PLAYBACK")
              return validate198.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:PROCESS_PLAYBACK" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === errors)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.file === void 0 && (missing1 = "file") || data1.torrentBytes === void 0 && (missing1 = "torrentBytes") || data1.meta === void 0 && (missing1 = "meta") || data1.startedAt === void 0 && (missing1 = "startedAt") || data1.currentTime === void 0 && (missing1 = "currentTime") || data1.fileIndex === void 0 && (missing1 = "fileIndex"))
                    return validate198.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/page.openedFile/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "file" || key1 === "torrentBytes" || key1 === "meta" || key1 === "startedAt" || key1 === "currentTime" || key1 === "fileIndex")) {
                        return validate198.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/page.openedFile/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.file !== void 0) {
                        let data2 = data1.file, _errs7 = errors;
                        if (!(data2 && typeof data2 == "object" && !Array.isArray(data2)))
                          return validate198.errors = [{ instancePath: instancePath + "/data/file", schemaPath: "#/components/schemas/page.openedFile/properties/file/type", keyword: "type", params: { type: "object" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.torrentBytes !== void 0) {
                          let data3 = data1.torrentBytes, _errs9 = errors;
                          if (!(data3 && typeof data3 == "object" && !Array.isArray(data3)))
                            return validate198.errors = [{ instancePath: instancePath + "/data/torrentBytes", schemaPath: "#/components/schemas/page.openedFile/properties/torrentBytes/type", keyword: "type", params: { type: "object" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.meta !== void 0) {
                            let data4 = data1.meta, _errs11 = errors;
                            if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)))
                              return validate198.errors = [{ instancePath: instancePath + "/data/meta", schemaPath: "#/components/schemas/page.openedFile/properties/meta/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2) {
                            if (data1.startedAt !== void 0) {
                              let _errs13 = errors;
                              if (typeof data1.startedAt != "number")
                                return validate198.errors = [{ instancePath: instancePath + "/data/startedAt", schemaPath: "#/components/schemas/page.openedFile/properties/startedAt/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid2 = _errs13 === errors;
                            } else
                              var valid2 = !0;
                            if (valid2) {
                              if (data1.currentTime !== void 0) {
                                let data6 = data1.currentTime, _errs15 = errors;
                                if (typeof data6 != "number" && data6 !== null)
                                  return validate198.errors = [{ instancePath: instancePath + "/data/currentTime", schemaPath: "#/components/schemas/page.openedFile/properties/currentTime/type", keyword: "type", params: { type: schema155.properties.currentTime.type } }], !1;
                                var valid2 = _errs15 === errors;
                              } else
                                var valid2 = !0;
                              if (valid2)
                                if (data1.fileIndex !== void 0) {
                                  let data7 = data1.fileIndex, _errs17 = errors;
                                  if (!(typeof data7 == "number" && !(data7 % 1) && !isNaN(data7)) && data7 !== null)
                                    return validate198.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/page.openedFile/properties/fileIndex/type", keyword: "type", params: { type: schema155.properties.fileIndex.type } }], !1;
                                  if (errors === _errs17 && typeof data7 == "number") {
                                    if (data7 > 9007199254740991 || isNaN(data7))
                                      return validate198.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/page.openedFile/properties/fileIndex/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                    if (data7 < 0 || isNaN(data7))
                                      return validate198.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/page.openedFile/properties/fileIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  }
                                  var valid2 = _errs17 === errors;
                                } else
                                  var valid2 = !0;
                            }
                          }
                        }
                      }
                    }
                  }
                } else
                  return validate198.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/components/schemas/page.openedFile/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate198.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate198.errors = vErrors, errors === 0;
}
function validate197(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate198(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate198.errors : vErrors.concat(validate198.errors), errors = vErrors.length), validate197.errors = vErrors, errors === 0;
}
var check43 = validate200;
var schema168 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "LOADING:PROCESS_MAGNET" }, data: { type: "object", additionalProperties: !1, required: ["magnetUri", "currentTime", "fileIndex"], properties: { magnetUri: { type: "string" }, currentTime: { type: ["number", "null"] }, fileIndex: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, startedAt: { type: "number" } } } } };
function validate200(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate200.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate200.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "LOADING:PROCESS_MAGNET")
              return validate200.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:PROCESS_MAGNET" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.magnetUri === void 0 && (missing1 = "magnetUri") || data1.currentTime === void 0 && (missing1 = "currentTime") || data1.fileIndex === void 0 && (missing1 = "fileIndex"))
                    return validate200.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "magnetUri" || key1 === "currentTime" || key1 === "fileIndex" || key1 === "startedAt")) {
                        return validate200.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.magnetUri !== void 0) {
                        let _errs7 = errors;
                        if (typeof data1.magnetUri != "string")
                          return validate200.errors = [{ instancePath: instancePath + "/data/magnetUri", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/properties/magnetUri/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.currentTime !== void 0) {
                          let data3 = data1.currentTime, _errs9 = errors;
                          if (typeof data3 != "number" && data3 !== null)
                            return validate200.errors = [{ instancePath: instancePath + "/data/currentTime", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/properties/currentTime/type", keyword: "type", params: { type: schema168.properties.data.properties.currentTime.type } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.fileIndex !== void 0) {
                            let data4 = data1.fileIndex, _errs11 = errors;
                            if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4)) && data4 !== null)
                              return validate200.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/properties/fileIndex/type", keyword: "type", params: { type: schema168.properties.data.properties.fileIndex.type } }], !1;
                            if (errors === _errs11 && typeof data4 == "number") {
                              if (data4 > 9007199254740991 || isNaN(data4))
                                return validate200.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/properties/fileIndex/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                              if (data4 < 0 || isNaN(data4))
                                return validate200.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/properties/fileIndex/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                            }
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2)
                            if (data1.startedAt !== void 0) {
                              let _errs13 = errors;
                              if (typeof data1.startedAt != "number")
                                return validate200.errors = [{ instancePath: instancePath + "/data/startedAt", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/properties/startedAt/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid2 = _errs13 === errors;
                            } else
                              var valid2 = !0;
                        }
                      }
                    }
                  }
                } else
                  return validate200.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate200.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PROCESS_MAGNET/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate200.errors = vErrors, errors === 0;
}
var check44 = validate201;
function validate201(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate201.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.FILE_CHOICE_READY/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate201.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.FILE_CHOICE_READY/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "LOADING:FILE_CHOICE_READY")
              return validate201.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/LOADING.FILE_CHOICE_READY/payload/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:FILE_CHOICE_READY" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate201.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.FILE_CHOICE_READY/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate201.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.FILE_CHOICE_READY/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate201.errors = vErrors, errors === 0;
}
var check45 = validate202;
function validate202(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate202.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate202.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "LOADING:PLAYBACK_READY")
              return validate202.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:PLAYBACK_READY" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.viewerWantsPlayback === void 0 && (missing1 = "viewerWantsPlayback"))
                    return validate202.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "viewerWantsPlayback") {
                        return validate202.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.viewerWantsPlayback !== void 0 && typeof data1.viewerWantsPlayback != "boolean")
                      return validate202.errors = [{ instancePath: instancePath + "/data/viewerWantsPlayback", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/properties/data/properties/viewerWantsPlayback/type", keyword: "type", params: { type: "boolean" } }], !1;
                  }
                } else
                  return validate202.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate202.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PLAYBACK_READY/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate202.errors = vErrors, errors === 0;
}
var check46 = validate203;
function validate204(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate204.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate204.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "LOADING:FILE_CHOSEN")
              return validate204.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:FILE_CHOSEN" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.fileIndex === void 0 && (missing1 = "fileIndex"))
                    return validate204.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "fileIndex" || key1 === "startedAt" || key1 === "originalOpen")) {
                        return validate204.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.fileIndex !== void 0) {
                        let data2 = data1.fileIndex, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate204.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate204.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate204.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.startedAt !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.startedAt != "number")
                            return validate204.errors = [{ instancePath: instancePath + "/data/startedAt", schemaPath: "#/properties/data/properties/startedAt/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1)
                          if (data1.originalOpen !== void 0) {
                            let _errs11 = errors;
                            if (typeof data1.originalOpen != "boolean")
                              return validate204.errors = [{ instancePath: instancePath + "/data/originalOpen", schemaPath: "#/properties/data/properties/originalOpen/type", keyword: "type", params: { type: "boolean" } }], !1;
                            var valid1 = _errs11 === errors;
                          } else
                            var valid1 = !0;
                      }
                    }
                  }
                } else
                  return validate204.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate204.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate204.errors = vErrors, errors === 0;
}
function validate203(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate204(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate204.errors : vErrors.concat(validate204.errors), errors = vErrors.length), validate203.errors = vErrors, errors === 0;
}
var check47 = validate206;
function validate206(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate206.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate206.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "LOADING:PLAYBACK_FAILED")
              return validate206.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/properties/type/const", keyword: "const", params: { allowedValue: "LOADING:PLAYBACK_FAILED" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.description === void 0 && (missing1 = "description") || data1.canRetry === void 0 && (missing1 = "canRetry"))
                    return validate206.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "description" || key1 === "canRetry")) {
                        return validate206.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.description !== void 0) {
                        let _errs7 = errors;
                        if (typeof data1.description != "string")
                          return validate206.errors = [{ instancePath: instancePath + "/data/description", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/properties/data/properties/description/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2)
                        if (data1.canRetry !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.canRetry != "boolean")
                            return validate206.errors = [{ instancePath: instancePath + "/data/canRetry", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/properties/data/properties/canRetry/type", keyword: "type", params: { type: "boolean" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                    }
                  }
                } else
                  return validate206.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate206.errors = [{ instancePath, schemaPath: "contract#/components/messages/LOADING.PLAYBACK_FAILED/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate206.errors = vErrors, errors === 0;
}
var check48 = validate207;
var schema179 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "MEDIA_INFO:CHAPTERS" }, data: { type: ["object", "null"] } } };
function validate207(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate207.errors = [{ instancePath, schemaPath: "contract#/components/messages/MEDIA_INFO.CHAPTERS/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate207.errors = [{ instancePath, schemaPath: "contract#/components/messages/MEDIA_INFO.CHAPTERS/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "MEDIA_INFO:CHAPTERS")
              return validate207.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/MEDIA_INFO.CHAPTERS/payload/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:CHAPTERS" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (!(data1 && typeof data1 == "object" && !Array.isArray(data1)) && data1 !== null)
                return validate207.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/MEDIA_INFO.CHAPTERS/payload/properties/data/type", keyword: "type", params: { type: schema179.properties.data.type } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate207.errors = [{ instancePath, schemaPath: "contract#/components/messages/MEDIA_INFO.CHAPTERS/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate207.errors = vErrors, errors === 0;
}
var check49 = validate208;
var schema181 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "MEDIA_INFO:SELECTED" }, data: { type: "object", additionalProperties: !1, required: ["selection", "names", "category"], properties: { selection: { $ref: "#/components/schemas/whole" }, names: { type: "array", items: { type: "string" } }, category: { type: ["string", "null"] }, createdAt: { type: ["integer", "null"] }, record: { type: ["object", "null"] }, recordFileIndex: { $ref: "#/components/schemas/whole" } } } } };
function validate209(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate209.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate209.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:SELECTED")
              return validate209.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:SELECTED" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.selection === void 0 && (missing1 = "selection") || data1.names === void 0 && (missing1 = "names") || data1.category === void 0 && (missing1 = "category"))
                    return validate209.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "selection" || key1 === "names" || key1 === "category" || key1 === "createdAt" || key1 === "record" || key1 === "recordFileIndex")) {
                        return validate209.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.selection !== void 0) {
                        let data2 = data1.selection, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate209.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate209.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate209.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.names !== void 0) {
                          let data3 = data1.names, _errs9 = errors;
                          if (errors === _errs9)
                            if (Array.isArray(data3)) {
                              var valid3 = !0;
                              let len0 = data3.length;
                              for (let i0 = 0; i0 < len0; i0++) {
                                let _errs11 = errors;
                                if (typeof data3[i0] != "string")
                                  return validate209.errors = [{ instancePath: instancePath + "/data/names/" + i0, schemaPath: "#/properties/data/properties/names/items/type", keyword: "type", params: { type: "string" } }], !1;
                                var valid3 = _errs11 === errors;
                                if (!valid3)
                                  break;
                              }
                            } else
                              return validate209.errors = [{ instancePath: instancePath + "/data/names", schemaPath: "#/properties/data/properties/names/type", keyword: "type", params: { type: "array" } }], !1;
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1) {
                          if (data1.category !== void 0) {
                            let data5 = data1.category, _errs13 = errors;
                            if (typeof data5 != "string" && data5 !== null)
                              return validate209.errors = [{ instancePath: instancePath + "/data/category", schemaPath: "#/properties/data/properties/category/type", keyword: "type", params: { type: schema181.properties.data.properties.category.type } }], !1;
                            var valid1 = _errs13 === errors;
                          } else
                            var valid1 = !0;
                          if (valid1) {
                            if (data1.createdAt !== void 0) {
                              let data6 = data1.createdAt, _errs15 = errors;
                              if (!(typeof data6 == "number" && !(data6 % 1) && !isNaN(data6)) && data6 !== null)
                                return validate209.errors = [{ instancePath: instancePath + "/data/createdAt", schemaPath: "#/properties/data/properties/createdAt/type", keyword: "type", params: { type: schema181.properties.data.properties.createdAt.type } }], !1;
                              var valid1 = _errs15 === errors;
                            } else
                              var valid1 = !0;
                            if (valid1) {
                              if (data1.record !== void 0) {
                                let data7 = data1.record, _errs17 = errors;
                                if (!(data7 && typeof data7 == "object" && !Array.isArray(data7)) && data7 !== null)
                                  return validate209.errors = [{ instancePath: instancePath + "/data/record", schemaPath: "#/properties/data/properties/record/type", keyword: "type", params: { type: schema181.properties.data.properties.record.type } }], !1;
                                var valid1 = _errs17 === errors;
                              } else
                                var valid1 = !0;
                              if (valid1)
                                if (data1.recordFileIndex !== void 0) {
                                  let data8 = data1.recordFileIndex, _errs19 = errors, _errs20 = errors;
                                  if (!(typeof data8 == "number" && !(data8 % 1) && !isNaN(data8)))
                                    return validate209.errors = [{ instancePath: instancePath + "/data/recordFileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                  if (errors === _errs20 && typeof data8 == "number") {
                                    if (data8 > 9007199254740991 || isNaN(data8))
                                      return validate209.errors = [{ instancePath: instancePath + "/data/recordFileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                    if (data8 < 0 || isNaN(data8))
                                      return validate209.errors = [{ instancePath: instancePath + "/data/recordFileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  }
                                  var valid1 = _errs19 === errors;
                                } else
                                  var valid1 = !0;
                            }
                          }
                        }
                      }
                    }
                  }
                } else
                  return validate209.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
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
var check50 = validate211;
var schema185 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "MEDIA_INFO:CONTENTS" }, data: { type: "object", additionalProperties: !1, required: ["selection", "contents"], properties: { selection: { $ref: "#/components/schemas/whole" }, contents: { type: ["object", "null"] } } } } };
function validate212(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate212.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate212.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:CONTENTS")
              return validate212.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:CONTENTS" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.selection === void 0 && (missing1 = "selection") || data1.contents === void 0 && (missing1 = "contents"))
                    return validate212.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "selection" || key1 === "contents")) {
                        return validate212.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.selection !== void 0) {
                        let data2 = data1.selection, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate212.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate212.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate212.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1)
                        if (data1.contents !== void 0) {
                          let data3 = data1.contents, _errs9 = errors;
                          if (!(data3 && typeof data3 == "object" && !Array.isArray(data3)) && data3 !== null)
                            return validate212.errors = [{ instancePath: instancePath + "/data/contents", schemaPath: "#/properties/data/properties/contents/type", keyword: "type", params: { type: schema185.properties.data.properties.contents.type } }], !1;
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                    }
                  }
                } else
                  return validate212.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate212.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate212.errors = vErrors, errors === 0;
}
function validate211(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate212(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate212.errors : vErrors.concat(validate212.errors), errors = vErrors.length), validate211.errors = vErrors, errors === 0;
}
var check51 = validate214;
function validate215(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate215.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate215.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:WANT_FILES")
              return validate215.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:WANT_FILES" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.fileIndexes === void 0 && (missing1 = "fileIndexes"))
                    return validate215.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (key1 !== "fileIndexes") {
                        return validate215.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors && data1.fileIndexes !== void 0) {
                      let data2 = data1.fileIndexes;
                      if (errors === errors)
                        if (Array.isArray(data2)) {
                          var valid2 = !0;
                          let len0 = data2.length;
                          for (let i0 = 0; i0 < len0; i0++) {
                            let data3 = data2[i0], _errs8 = errors, _errs9 = errors;
                            if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                              return validate215.errors = [{ instancePath: instancePath + "/data/fileIndexes/" + i0, schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                            if (errors === _errs9 && typeof data3 == "number") {
                              if (data3 > 9007199254740991 || isNaN(data3))
                                return validate215.errors = [{ instancePath: instancePath + "/data/fileIndexes/" + i0, schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                              if (data3 < 0 || isNaN(data3))
                                return validate215.errors = [{ instancePath: instancePath + "/data/fileIndexes/" + i0, schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                            }
                            var valid2 = _errs8 === errors;
                            if (!valid2)
                              break;
                          }
                        } else
                          return validate215.errors = [{ instancePath: instancePath + "/data/fileIndexes", schemaPath: "#/properties/data/properties/fileIndexes/type", keyword: "type", params: { type: "array" } }], !1;
                    }
                  }
                } else
                  return validate215.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate215.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate215.errors = vErrors, errors === 0;
}
function validate214(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate215(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate215.errors : vErrors.concat(validate215.errors), errors = vErrors.length), validate214.errors = vErrors, errors === 0;
}
var check52 = validate217;
function validate218(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate218.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate218.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:SUBTITLE_EVIDENCE")
              return validate218.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:SUBTITLE_EVIDENCE" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.fileIndex === void 0 && (missing1 = "fileIndex") || data1.vtt === void 0 && (missing1 = "vtt"))
                    return validate218.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "fileIndex" || key1 === "vtt")) {
                        return validate218.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.fileIndex !== void 0) {
                        let data2 = data1.fileIndex, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate218.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate218.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate218.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1)
                        if (data1.vtt !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.vtt != "string")
                            return validate218.errors = [{ instancePath: instancePath + "/data/vtt", schemaPath: "#/properties/data/properties/vtt/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                    }
                  }
                } else
                  return validate218.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate218.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate218.errors = vErrors, errors === 0;
}
function validate217(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate218(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate218.errors : vErrors.concat(validate218.errors), errors = vErrors.length), validate217.errors = vErrors, errors === 0;
}
var check53 = validate220;
function validate221(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate221.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate221.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:FINGERPRINT")
              return validate221.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:FINGERPRINT" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.selection === void 0 && (missing1 = "selection") || data1.fileIndex === void 0 && (missing1 = "fileIndex") || data1.fingerprint === void 0 && (missing1 = "fingerprint"))
                    return validate221.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "selection" || key1 === "fileIndex" || key1 === "fingerprint")) {
                        return validate221.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.selection !== void 0) {
                        let data2 = data1.selection, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate221.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate221.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate221.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.fileIndex !== void 0) {
                          let data3 = data1.fileIndex, _errs9 = errors, _errs10 = errors;
                          if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                            return validate221.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs10 && typeof data3 == "number") {
                            if (data3 > 9007199254740991 || isNaN(data3))
                              return validate221.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                            if (data3 < 0 || isNaN(data3))
                              return validate221.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                          }
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1)
                          if (data1.fingerprint !== void 0) {
                            let data4 = data1.fingerprint, _errs12 = errors;
                            if (errors === _errs12)
                              if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
                                let missing2;
                                if (data4.hash === void 0 && (missing2 = "hash") || data4.size === void 0 && (missing2 = "size"))
                                  return validate221.errors = [{ instancePath: instancePath + "/data/fingerprint", schemaPath: "#/properties/data/properties/fingerprint/required", keyword: "required", params: { missingProperty: missing2 } }], !1;
                                {
                                  let _errs14 = errors;
                                  for (let key2 in data4)
                                    if (!(key2 === "hash" || key2 === "size")) {
                                      return validate221.errors = [{ instancePath: instancePath + "/data/fingerprint", schemaPath: "#/properties/data/properties/fingerprint/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                                      break;
                                    }
                                  if (_errs14 === errors) {
                                    if (data4.hash !== void 0) {
                                      let _errs15 = errors;
                                      if (typeof data4.hash != "string")
                                        return validate221.errors = [{ instancePath: instancePath + "/data/fingerprint/hash", schemaPath: "#/properties/data/properties/fingerprint/properties/hash/type", keyword: "type", params: { type: "string" } }], !1;
                                      var valid4 = _errs15 === errors;
                                    } else
                                      var valid4 = !0;
                                    if (valid4)
                                      if (data4.size !== void 0) {
                                        let data6 = data4.size, _errs17 = errors, _errs18 = errors;
                                        if (!(typeof data6 == "number" && !(data6 % 1) && !isNaN(data6)))
                                          return validate221.errors = [{ instancePath: instancePath + "/data/fingerprint/size", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                        if (errors === _errs18 && typeof data6 == "number") {
                                          if (data6 > 9007199254740991 || isNaN(data6))
                                            return validate221.errors = [{ instancePath: instancePath + "/data/fingerprint/size", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                          if (data6 < 0 || isNaN(data6))
                                            return validate221.errors = [{ instancePath: instancePath + "/data/fingerprint/size", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                        }
                                        var valid4 = _errs17 === errors;
                                      } else
                                        var valid4 = !0;
                                  }
                                }
                              } else
                                return validate221.errors = [{ instancePath: instancePath + "/data/fingerprint", schemaPath: "#/properties/data/properties/fingerprint/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid1 = _errs12 === errors;
                          } else
                            var valid1 = !0;
                      }
                    }
                  }
                } else
                  return validate221.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate221.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate221.errors = vErrors, errors === 0;
}
function validate220(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate221(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate221.errors : vErrors.concat(validate221.errors), errors = vErrors.length), validate220.errors = vErrors, errors === 0;
}
var check54 = validate223;
function validate224(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate224.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate224.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:HASH_IDENTITY")
              return validate224.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:HASH_IDENTITY" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.selection === void 0 && (missing1 = "selection") || data1.fileIndex === void 0 && (missing1 = "fileIndex") || data1.identity === void 0 && (missing1 = "identity"))
                    return validate224.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "selection" || key1 === "fileIndex" || key1 === "identity")) {
                        return validate224.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.selection !== void 0) {
                        let data2 = data1.selection, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate224.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate224.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate224.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.fileIndex !== void 0) {
                          let data3 = data1.fileIndex, _errs9 = errors, _errs10 = errors;
                          if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                            return validate224.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs10 && typeof data3 == "number") {
                            if (data3 > 9007199254740991 || isNaN(data3))
                              return validate224.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                            if (data3 < 0 || isNaN(data3))
                              return validate224.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                          }
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1)
                          if (data1.identity !== void 0) {
                            let data4 = data1.identity, _errs12 = errors;
                            if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)))
                              return validate224.errors = [{ instancePath: instancePath + "/data/identity", schemaPath: "#/properties/data/properties/identity/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid1 = _errs12 === errors;
                          } else
                            var valid1 = !0;
                      }
                    }
                  }
                } else
                  return validate224.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate224.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate224.errors = vErrors, errors === 0;
}
function validate223(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate224(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate224.errors : vErrors.concat(validate224.errors), errors = vErrors.length), validate223.errors = vErrors, errors === 0;
}
var check55 = validate226;
function validate227(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate227.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate227.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:CONTAINER")
              return validate227.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:CONTAINER" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.selection === void 0 && (missing1 = "selection") || data1.fileIndex === void 0 && (missing1 = "fileIndex") || data1.container === void 0 && (missing1 = "container"))
                    return validate227.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "selection" || key1 === "fileIndex" || key1 === "container")) {
                        return validate227.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.selection !== void 0) {
                        let data2 = data1.selection, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate227.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate227.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate227.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.fileIndex !== void 0) {
                          let data3 = data1.fileIndex, _errs9 = errors, _errs10 = errors;
                          if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                            return validate227.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs10 && typeof data3 == "number") {
                            if (data3 > 9007199254740991 || isNaN(data3))
                              return validate227.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                            if (data3 < 0 || isNaN(data3))
                              return validate227.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                          }
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1)
                          if (data1.container !== void 0) {
                            let data4 = data1.container, _errs12 = errors;
                            if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)))
                              return validate227.errors = [{ instancePath: instancePath + "/data/container", schemaPath: "#/properties/data/properties/container/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid1 = _errs12 === errors;
                          } else
                            var valid1 = !0;
                      }
                    }
                  }
                } else
                  return validate227.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate227.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate227.errors = vErrors, errors === 0;
}
function validate226(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate227(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate227.errors : vErrors.concat(validate227.errors), errors = vErrors.length), validate226.errors = vErrors, errors === 0;
}
var check56 = validate229;
function validate230(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate230.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate230.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:CONTAINER_COVER")
              return validate230.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:CONTAINER_COVER" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.selection === void 0 && (missing1 = "selection") || data1.fileIndex === void 0 && (missing1 = "fileIndex") || data1.cover === void 0 && (missing1 = "cover"))
                    return validate230.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "selection" || key1 === "fileIndex" || key1 === "cover")) {
                        return validate230.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.selection !== void 0) {
                        let data2 = data1.selection, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate230.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate230.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate230.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.fileIndex !== void 0) {
                          let data3 = data1.fileIndex, _errs9 = errors, _errs10 = errors;
                          if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                            return validate230.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs10 && typeof data3 == "number") {
                            if (data3 > 9007199254740991 || isNaN(data3))
                              return validate230.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                            if (data3 < 0 || isNaN(data3))
                              return validate230.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                          }
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1)
                          if (data1.cover !== void 0) {
                            let data4 = data1.cover, _errs12 = errors;
                            if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)))
                              return validate230.errors = [{ instancePath: instancePath + "/data/cover", schemaPath: "#/properties/data/properties/cover/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid1 = _errs12 === errors;
                          } else
                            var valid1 = !0;
                      }
                    }
                  }
                } else
                  return validate230.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate230.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate230.errors = vErrors, errors === 0;
}
function validate229(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate230(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate230.errors : vErrors.concat(validate230.errors), errors = vErrors.length), validate229.errors = vErrors, errors === 0;
}
var check57 = validate232;
function validate233(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate233.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate233.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "MEDIA_INFO:PROBED")
              return validate233.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "MEDIA_INFO:PROBED" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.selection === void 0 && (missing1 = "selection") || data1.fileIndex === void 0 && (missing1 = "fileIndex") || data1.durationSeconds === void 0 && (missing1 = "durationSeconds") || data1.audioLanguages === void 0 && (missing1 = "audioLanguages"))
                    return validate233.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "selection" || key1 === "fileIndex" || key1 === "durationSeconds" || key1 === "audioLanguages")) {
                        return validate233.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.selection !== void 0) {
                        let data2 = data1.selection, _errs6 = errors, _errs7 = errors;
                        if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                          return validate233.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                        if (errors === _errs7 && typeof data2 == "number") {
                          if (data2 > 9007199254740991 || isNaN(data2))
                            return validate233.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                          if (data2 < 0 || isNaN(data2))
                            return validate233.errors = [{ instancePath: instancePath + "/data/selection", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                        }
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.fileIndex !== void 0) {
                          let data3 = data1.fileIndex, _errs9 = errors, _errs10 = errors;
                          if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                            return validate233.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs10 && typeof data3 == "number") {
                            if (data3 > 9007199254740991 || isNaN(data3))
                              return validate233.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                            if (data3 < 0 || isNaN(data3))
                              return validate233.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                          }
                          var valid1 = _errs9 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1) {
                          if (data1.durationSeconds !== void 0) {
                            let _errs12 = errors;
                            if (typeof data1.durationSeconds != "number")
                              return validate233.errors = [{ instancePath: instancePath + "/data/durationSeconds", schemaPath: "#/properties/data/properties/durationSeconds/type", keyword: "type", params: { type: "number" } }], !1;
                            var valid1 = _errs12 === errors;
                          } else
                            var valid1 = !0;
                          if (valid1)
                            if (data1.audioLanguages !== void 0) {
                              let data5 = data1.audioLanguages, _errs14 = errors;
                              if (errors === _errs14)
                                if (Array.isArray(data5)) {
                                  var valid4 = !0;
                                  let len0 = data5.length;
                                  for (let i0 = 0; i0 < len0; i0++) {
                                    let _errs16 = errors;
                                    if (typeof data5[i0] != "string")
                                      return validate233.errors = [{ instancePath: instancePath + "/data/audioLanguages/" + i0, schemaPath: "#/properties/data/properties/audioLanguages/items/type", keyword: "type", params: { type: "string" } }], !1;
                                    var valid4 = _errs16 === errors;
                                    if (!valid4)
                                      break;
                                  }
                                } else
                                  return validate233.errors = [{ instancePath: instancePath + "/data/audioLanguages", schemaPath: "#/properties/data/properties/audioLanguages/type", keyword: "type", params: { type: "array" } }], !1;
                              var valid1 = _errs14 === errors;
                            } else
                              var valid1 = !0;
                        }
                      }
                    }
                  }
                } else
                  return validate233.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate233.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate233.errors = vErrors, errors === 0;
}
function validate232(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate233(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate233.errors : vErrors.concat(validate233.errors), errors = vErrors.length), validate232.errors = vErrors, errors === 0;
}
var check58 = validate235;
function validate235(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate235.errors = [{ instancePath, schemaPath: "contract#/components/messages/ERROR.SHOW/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate235.errors = [{ instancePath, schemaPath: "contract#/components/messages/ERROR.SHOW/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "ERROR:SHOW")
              return validate235.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/type/const", keyword: "const", params: { allowedValue: "ERROR:SHOW" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.title === void 0 && (missing1 = "title") || data1.description === void 0 && (missing1 = "description") || data1.canGoBackToPlaylist === void 0 && (missing1 = "canGoBackToPlaylist") || data1.canRetry === void 0 && (missing1 = "canRetry"))
                    return validate235.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "title" || key1 === "description" || key1 === "canGoBackToPlaylist" || key1 === "canRetry")) {
                        return validate235.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.title !== void 0) {
                        let _errs7 = errors;
                        if (typeof data1.title != "string")
                          return validate235.errors = [{ instancePath: instancePath + "/data/title", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/data/properties/title/type", keyword: "type", params: { type: "string" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.description !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.description != "string")
                            return validate235.errors = [{ instancePath: instancePath + "/data/description", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/data/properties/description/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.canGoBackToPlaylist !== void 0) {
                            let _errs11 = errors;
                            if (typeof data1.canGoBackToPlaylist != "boolean")
                              return validate235.errors = [{ instancePath: instancePath + "/data/canGoBackToPlaylist", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/data/properties/canGoBackToPlaylist/type", keyword: "type", params: { type: "boolean" } }], !1;
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2)
                            if (data1.canRetry !== void 0) {
                              let _errs13 = errors;
                              if (typeof data1.canRetry != "boolean")
                                return validate235.errors = [{ instancePath: instancePath + "/data/canRetry", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/data/properties/canRetry/type", keyword: "type", params: { type: "boolean" } }], !1;
                              var valid2 = _errs13 === errors;
                            } else
                              var valid2 = !0;
                        }
                      }
                    }
                  }
                } else
                  return validate235.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/ERROR.SHOW/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate235.errors = [{ instancePath, schemaPath: "contract#/components/messages/ERROR.SHOW/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate235.errors = vErrors, errors === 0;
}
var check59 = validate236;
var schema217 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "PLAYER:BUFFER" }, data: { type: "object", additionalProperties: !1, required: ["bufferedAhead", "fillSpanMs", "remainingSeconds", "fillRate"], properties: { bufferedAhead: { type: "number" }, fillSpanMs: { type: "number" }, remainingSeconds: { type: ["number", "null"] }, fillRate: { type: ["number", "null"] } } } } };
function validate236(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate236.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate236.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:BUFFER")
              return validate236.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:BUFFER" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.bufferedAhead === void 0 && (missing1 = "bufferedAhead") || data1.fillSpanMs === void 0 && (missing1 = "fillSpanMs") || data1.remainingSeconds === void 0 && (missing1 = "remainingSeconds") || data1.fillRate === void 0 && (missing1 = "fillRate"))
                    return validate236.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "bufferedAhead" || key1 === "fillSpanMs" || key1 === "remainingSeconds" || key1 === "fillRate")) {
                        return validate236.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.bufferedAhead !== void 0) {
                        let _errs7 = errors;
                        if (typeof data1.bufferedAhead != "number")
                          return validate236.errors = [{ instancePath: instancePath + "/data/bufferedAhead", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/data/properties/bufferedAhead/type", keyword: "type", params: { type: "number" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.fillSpanMs !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.fillSpanMs != "number")
                            return validate236.errors = [{ instancePath: instancePath + "/data/fillSpanMs", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/data/properties/fillSpanMs/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.remainingSeconds !== void 0) {
                            let data4 = data1.remainingSeconds, _errs11 = errors;
                            if (typeof data4 != "number" && data4 !== null)
                              return validate236.errors = [{ instancePath: instancePath + "/data/remainingSeconds", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/data/properties/remainingSeconds/type", keyword: "type", params: { type: schema217.properties.data.properties.remainingSeconds.type } }], !1;
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2)
                            if (data1.fillRate !== void 0) {
                              let data5 = data1.fillRate, _errs13 = errors;
                              if (typeof data5 != "number" && data5 !== null)
                                return validate236.errors = [{ instancePath: instancePath + "/data/fillRate", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/data/properties/fillRate/type", keyword: "type", params: { type: schema217.properties.data.properties.fillRate.type } }], !1;
                              var valid2 = _errs13 === errors;
                            } else
                              var valid2 = !0;
                        }
                      }
                    }
                  }
                } else
                  return validate236.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate236.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.BUFFER/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate236.errors = vErrors, errors === 0;
}
var check60 = validate237;
function validate237(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate237.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate237.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:FIRST_FRAME")
              return validate237.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:FIRST_FRAME" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.action === void 0 && (missing1 = "action") || data1.frameAt === void 0 && (missing1 = "frameAt") || data1.confirmedAt === void 0 && (missing1 = "confirmedAt") || data1.elapsedMs === void 0 && (missing1 = "elapsedMs") || data1.mediaTime === void 0 && (missing1 = "mediaTime") || data1.presentedFrames === void 0 && (missing1 = "presentedFrames") || data1.audioRequired === void 0 && (missing1 = "audioRequired") || data1.audioReady === void 0 && (missing1 = "audioReady"))
                    return validate237.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "action" || key1 === "frameAt" || key1 === "confirmedAt" || key1 === "elapsedMs" || key1 === "mediaTime" || key1 === "presentedFrames" || key1 === "audioRequired" || key1 === "audioReady")) {
                        return validate237.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.action !== void 0) {
                        let data2 = data1.action, _errs7 = errors;
                        if (!(data2 && typeof data2 == "object" && !Array.isArray(data2)))
                          return validate237.errors = [{ instancePath: instancePath + "/data/action", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/action/type", keyword: "type", params: { type: "object" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.frameAt !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.frameAt != "number")
                            return validate237.errors = [{ instancePath: instancePath + "/data/frameAt", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/frameAt/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.confirmedAt !== void 0) {
                            let _errs11 = errors;
                            if (typeof data1.confirmedAt != "number")
                              return validate237.errors = [{ instancePath: instancePath + "/data/confirmedAt", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/confirmedAt/type", keyword: "type", params: { type: "number" } }], !1;
                            var valid2 = _errs11 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2) {
                            if (data1.elapsedMs !== void 0) {
                              let _errs13 = errors;
                              if (typeof data1.elapsedMs != "number")
                                return validate237.errors = [{ instancePath: instancePath + "/data/elapsedMs", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/elapsedMs/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid2 = _errs13 === errors;
                            } else
                              var valid2 = !0;
                            if (valid2) {
                              if (data1.mediaTime !== void 0) {
                                let _errs15 = errors;
                                if (typeof data1.mediaTime != "number")
                                  return validate237.errors = [{ instancePath: instancePath + "/data/mediaTime", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/mediaTime/type", keyword: "type", params: { type: "number" } }], !1;
                                var valid2 = _errs15 === errors;
                              } else
                                var valid2 = !0;
                              if (valid2) {
                                if (data1.presentedFrames !== void 0) {
                                  let _errs17 = errors;
                                  if (typeof data1.presentedFrames != "number")
                                    return validate237.errors = [{ instancePath: instancePath + "/data/presentedFrames", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/presentedFrames/type", keyword: "type", params: { type: "number" } }], !1;
                                  var valid2 = _errs17 === errors;
                                } else
                                  var valid2 = !0;
                                if (valid2) {
                                  if (data1.audioRequired !== void 0) {
                                    let _errs19 = errors;
                                    if (typeof data1.audioRequired != "boolean")
                                      return validate237.errors = [{ instancePath: instancePath + "/data/audioRequired", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/audioRequired/type", keyword: "type", params: { type: "boolean" } }], !1;
                                    var valid2 = _errs19 === errors;
                                  } else
                                    var valid2 = !0;
                                  if (valid2)
                                    if (data1.audioReady !== void 0) {
                                      let _errs21 = errors;
                                      if (typeof data1.audioReady != "boolean")
                                        return validate237.errors = [{ instancePath: instancePath + "/data/audioReady", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/properties/audioReady/type", keyword: "type", params: { type: "boolean" } }], !1;
                                      var valid2 = _errs21 === errors;
                                    } else
                                      var valid2 = !0;
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                } else
                  return validate237.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate237.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.FIRST_FRAME/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate237.errors = vErrors, errors === 0;
}
var check61 = validate238;
var schema221 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "PLAYER:FRAME_ENDPOINT" }, data: { type: "object", additionalProperties: !1, required: ["action", "at", "state", "forecast", "observed", "forecastRevision"], properties: { action: { type: ["object", "null"] }, at: { type: "number" }, state: { type: "string" }, forecast: { type: ["object", "null"] }, observed: { type: ["object", "null"] }, forecastRevision: { $ref: "#/components/schemas/whole" }, report: { type: "object" } } } } };
function validate239(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate239.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate239.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "PLAYER:FRAME_ENDPOINT")
              return validate239.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:FRAME_ENDPOINT" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.action === void 0 && (missing1 = "action") || data1.at === void 0 && (missing1 = "at") || data1.state === void 0 && (missing1 = "state") || data1.forecast === void 0 && (missing1 = "forecast") || data1.observed === void 0 && (missing1 = "observed") || data1.forecastRevision === void 0 && (missing1 = "forecastRevision"))
                    return validate239.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "action" || key1 === "at" || key1 === "state" || key1 === "forecast" || key1 === "observed" || key1 === "forecastRevision" || key1 === "report")) {
                        return validate239.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.action !== void 0) {
                        let data2 = data1.action, _errs6 = errors;
                        if (!(data2 && typeof data2 == "object" && !Array.isArray(data2)) && data2 !== null)
                          return validate239.errors = [{ instancePath: instancePath + "/data/action", schemaPath: "#/properties/data/properties/action/type", keyword: "type", params: { type: schema221.properties.data.properties.action.type } }], !1;
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.at !== void 0) {
                          let _errs8 = errors;
                          if (typeof data1.at != "number")
                            return validate239.errors = [{ instancePath: instancePath + "/data/at", schemaPath: "#/properties/data/properties/at/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid1 = _errs8 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1) {
                          if (data1.state !== void 0) {
                            let _errs10 = errors;
                            if (typeof data1.state != "string")
                              return validate239.errors = [{ instancePath: instancePath + "/data/state", schemaPath: "#/properties/data/properties/state/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid1 = _errs10 === errors;
                          } else
                            var valid1 = !0;
                          if (valid1) {
                            if (data1.forecast !== void 0) {
                              let data5 = data1.forecast, _errs12 = errors;
                              if (!(data5 && typeof data5 == "object" && !Array.isArray(data5)) && data5 !== null)
                                return validate239.errors = [{ instancePath: instancePath + "/data/forecast", schemaPath: "#/properties/data/properties/forecast/type", keyword: "type", params: { type: schema221.properties.data.properties.forecast.type } }], !1;
                              var valid1 = _errs12 === errors;
                            } else
                              var valid1 = !0;
                            if (valid1) {
                              if (data1.observed !== void 0) {
                                let data6 = data1.observed, _errs14 = errors;
                                if (!(data6 && typeof data6 == "object" && !Array.isArray(data6)) && data6 !== null)
                                  return validate239.errors = [{ instancePath: instancePath + "/data/observed", schemaPath: "#/properties/data/properties/observed/type", keyword: "type", params: { type: schema221.properties.data.properties.observed.type } }], !1;
                                var valid1 = _errs14 === errors;
                              } else
                                var valid1 = !0;
                              if (valid1) {
                                if (data1.forecastRevision !== void 0) {
                                  let data7 = data1.forecastRevision, _errs16 = errors, _errs17 = errors;
                                  if (!(typeof data7 == "number" && !(data7 % 1) && !isNaN(data7)))
                                    return validate239.errors = [{ instancePath: instancePath + "/data/forecastRevision", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                  if (errors === _errs17 && typeof data7 == "number") {
                                    if (data7 > 9007199254740991 || isNaN(data7))
                                      return validate239.errors = [{ instancePath: instancePath + "/data/forecastRevision", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                    if (data7 < 0 || isNaN(data7))
                                      return validate239.errors = [{ instancePath: instancePath + "/data/forecastRevision", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  }
                                  var valid1 = _errs16 === errors;
                                } else
                                  var valid1 = !0;
                                if (valid1)
                                  if (data1.report !== void 0) {
                                    let data8 = data1.report, _errs19 = errors;
                                    if (!(data8 && typeof data8 == "object" && !Array.isArray(data8)))
                                      return validate239.errors = [{ instancePath: instancePath + "/data/report", schemaPath: "#/properties/data/properties/report/type", keyword: "type", params: { type: "object" } }], !1;
                                    var valid1 = _errs19 === errors;
                                  } else
                                    var valid1 = !0;
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                } else
                  return validate239.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate239.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate239.errors = vErrors, errors === 0;
}
function validate238(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate239(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate239.errors : vErrors.concat(validate239.errors), errors = vErrors.length), validate238.errors = vErrors, errors === 0;
}
var check62 = validate241;
var schema224 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "PLAYER:FRAME_SAMPLE" }, data: { type: "object", additionalProperties: !1, required: ["scope", "at", "mediaTime", "presentedFrames", "paused", "seeking", "audioDecodedBytes"], properties: { scope: { $ref: "#/components/schemas/page.scope" }, at: { type: "number" }, mediaTime: { type: "number" }, presentedFrames: { type: "number" }, paused: { type: "boolean" }, seeking: { type: "boolean" }, audioDecodedBytes: { type: ["number", "null"] } } } } };
function validate243(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.id === void 0 && (missing0 = "id") || data.revision === void 0 && (missing0 = "revision"))
        return validate243.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "id" || key0 === "revision")) {
            return validate243.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.id !== void 0) {
            let _errs2 = errors;
            if (typeof data.id != "string")
              return validate243.errors = [{ instancePath: instancePath + "/id", schemaPath: "#/properties/id/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.revision !== void 0) {
              let data1 = data.revision, _errs4 = errors, _errs5 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate243.errors = [{ instancePath: instancePath + "/revision", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs5 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate243.errors = [{ instancePath: instancePath + "/revision", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate243.errors = [{ instancePath: instancePath + "/revision", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate243.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate243.errors = vErrors, errors === 0;
}
function validate242(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate242.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate242.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "PLAYER:FRAME_SAMPLE")
              return validate242.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:FRAME_SAMPLE" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.scope === void 0 && (missing1 = "scope") || data1.at === void 0 && (missing1 = "at") || data1.mediaTime === void 0 && (missing1 = "mediaTime") || data1.presentedFrames === void 0 && (missing1 = "presentedFrames") || data1.paused === void 0 && (missing1 = "paused") || data1.seeking === void 0 && (missing1 = "seeking") || data1.audioDecodedBytes === void 0 && (missing1 = "audioDecodedBytes"))
                    return validate242.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "scope" || key1 === "at" || key1 === "mediaTime" || key1 === "presentedFrames" || key1 === "paused" || key1 === "seeking" || key1 === "audioDecodedBytes")) {
                        return validate242.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.scope !== void 0) {
                        let _errs6 = errors;
                        validate243(data1.scope, { instancePath: instancePath + "/data/scope", parentData: data1, parentDataProperty: "scope", rootData }) || (vErrors = vErrors === null ? validate243.errors : vErrors.concat(validate243.errors), errors = vErrors.length);
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.at !== void 0) {
                          let _errs7 = errors;
                          if (typeof data1.at != "number")
                            return validate242.errors = [{ instancePath: instancePath + "/data/at", schemaPath: "#/properties/data/properties/at/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid1 = _errs7 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1) {
                          if (data1.mediaTime !== void 0) {
                            let _errs9 = errors;
                            if (typeof data1.mediaTime != "number")
                              return validate242.errors = [{ instancePath: instancePath + "/data/mediaTime", schemaPath: "#/properties/data/properties/mediaTime/type", keyword: "type", params: { type: "number" } }], !1;
                            var valid1 = _errs9 === errors;
                          } else
                            var valid1 = !0;
                          if (valid1) {
                            if (data1.presentedFrames !== void 0) {
                              let _errs11 = errors;
                              if (typeof data1.presentedFrames != "number")
                                return validate242.errors = [{ instancePath: instancePath + "/data/presentedFrames", schemaPath: "#/properties/data/properties/presentedFrames/type", keyword: "type", params: { type: "number" } }], !1;
                              var valid1 = _errs11 === errors;
                            } else
                              var valid1 = !0;
                            if (valid1) {
                              if (data1.paused !== void 0) {
                                let _errs13 = errors;
                                if (typeof data1.paused != "boolean")
                                  return validate242.errors = [{ instancePath: instancePath + "/data/paused", schemaPath: "#/properties/data/properties/paused/type", keyword: "type", params: { type: "boolean" } }], !1;
                                var valid1 = _errs13 === errors;
                              } else
                                var valid1 = !0;
                              if (valid1) {
                                if (data1.seeking !== void 0) {
                                  let _errs15 = errors;
                                  if (typeof data1.seeking != "boolean")
                                    return validate242.errors = [{ instancePath: instancePath + "/data/seeking", schemaPath: "#/properties/data/properties/seeking/type", keyword: "type", params: { type: "boolean" } }], !1;
                                  var valid1 = _errs15 === errors;
                                } else
                                  var valid1 = !0;
                                if (valid1)
                                  if (data1.audioDecodedBytes !== void 0) {
                                    let data8 = data1.audioDecodedBytes, _errs17 = errors;
                                    if (typeof data8 != "number" && data8 !== null)
                                      return validate242.errors = [{ instancePath: instancePath + "/data/audioDecodedBytes", schemaPath: "#/properties/data/properties/audioDecodedBytes/type", keyword: "type", params: { type: schema224.properties.data.properties.audioDecodedBytes.type } }], !1;
                                    var valid1 = _errs17 === errors;
                                  } else
                                    var valid1 = !0;
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                } else
                  return validate242.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate242.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate242.errors = vErrors, errors === 0;
}
function validate241(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate242(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate242.errors : vErrors.concat(validate242.errors), errors = vErrors.length), validate241.errors = vErrors, errors === 0;
}
var check63 = validate246;
var schema228 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "PLAYER:PLAY_PERMISSION" }, data: { type: "object", additionalProperties: !1, required: ["scope", "at", "state", "reason"], properties: { scope: { $ref: "#/components/schemas/page.scope" }, at: { type: "number" }, state: { type: "string" }, reason: { type: ["string", "null"] } } } } };
function validate247(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate247.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate247.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "PLAYER:PLAY_PERMISSION")
              return validate247.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:PLAY_PERMISSION" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.scope === void 0 && (missing1 = "scope") || data1.at === void 0 && (missing1 = "at") || data1.state === void 0 && (missing1 = "state") || data1.reason === void 0 && (missing1 = "reason"))
                    return validate247.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "scope" || key1 === "at" || key1 === "state" || key1 === "reason")) {
                        return validate247.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.scope !== void 0) {
                        let _errs6 = errors;
                        validate243(data1.scope, { instancePath: instancePath + "/data/scope", parentData: data1, parentDataProperty: "scope", rootData }) || (vErrors = vErrors === null ? validate243.errors : vErrors.concat(validate243.errors), errors = vErrors.length);
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1) {
                        if (data1.at !== void 0) {
                          let _errs7 = errors;
                          if (typeof data1.at != "number")
                            return validate247.errors = [{ instancePath: instancePath + "/data/at", schemaPath: "#/properties/data/properties/at/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid1 = _errs7 === errors;
                        } else
                          var valid1 = !0;
                        if (valid1) {
                          if (data1.state !== void 0) {
                            let _errs9 = errors;
                            if (typeof data1.state != "string")
                              return validate247.errors = [{ instancePath: instancePath + "/data/state", schemaPath: "#/properties/data/properties/state/type", keyword: "type", params: { type: "string" } }], !1;
                            var valid1 = _errs9 === errors;
                          } else
                            var valid1 = !0;
                          if (valid1)
                            if (data1.reason !== void 0) {
                              let data5 = data1.reason, _errs11 = errors;
                              if (typeof data5 != "string" && data5 !== null)
                                return validate247.errors = [{ instancePath: instancePath + "/data/reason", schemaPath: "#/properties/data/properties/reason/type", keyword: "type", params: { type: schema228.properties.data.properties.reason.type } }], !1;
                              var valid1 = _errs11 === errors;
                            } else
                              var valid1 = !0;
                        }
                      }
                    }
                  }
                } else
                  return validate247.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate247.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate247.errors = vErrors, errors === 0;
}
function validate246(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate247(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate247.errors : vErrors.concat(validate247.errors), errors = vErrors.length), validate246.errors = vErrors, errors === 0;
}
var check64 = validate250;
function validate250(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate250.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate250.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:DECLARED_TRACKS")
              return validate250.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:DECLARED_TRACKS" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.video === void 0 && (missing1 = "video") || data1.audio === void 0 && (missing1 = "audio"))
                    return validate250.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "video" || key1 === "audio")) {
                        return validate250.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.video !== void 0) {
                        let _errs7 = errors;
                        if (typeof data1.video != "boolean")
                          return validate250.errors = [{ instancePath: instancePath + "/data/video", schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/properties/data/properties/video/type", keyword: "type", params: { type: "boolean" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2)
                        if (data1.audio !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.audio != "boolean")
                            return validate250.errors = [{ instancePath: instancePath + "/data/audio", schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/properties/data/properties/audio/type", keyword: "type", params: { type: "boolean" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                    }
                  }
                } else
                  return validate250.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate250.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.DECLARED_TRACKS/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate250.errors = vErrors, errors === 0;
}
var check65 = validate251;
function validate252(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate252.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate252.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "PLAYER:BUFFER_CEILING")
              return validate252.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:BUFFER_CEILING" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.ceilingSeconds === void 0 && (missing1 = "ceilingSeconds"))
                    return validate252.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "ceilingSeconds" || key1 === "attemptId")) {
                        return validate252.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.ceilingSeconds !== void 0) {
                        let _errs6 = errors;
                        if (typeof data1.ceilingSeconds != "number")
                          return validate252.errors = [{ instancePath: instancePath + "/data/ceilingSeconds", schemaPath: "#/properties/data/properties/ceilingSeconds/type", keyword: "type", params: { type: "number" } }], !1;
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1)
                        if (data1.attemptId !== void 0) {
                          let data3 = data1.attemptId, _errs8 = errors, _errs9 = errors;
                          if (!(typeof data3 == "number" && !(data3 % 1) && !isNaN(data3)))
                            return validate252.errors = [{ instancePath: instancePath + "/data/attemptId", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs9 && typeof data3 == "number") {
                            if (data3 > 9007199254740991 || isNaN(data3))
                              return validate252.errors = [{ instancePath: instancePath + "/data/attemptId", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                            if (data3 < 0 || isNaN(data3))
                              return validate252.errors = [{ instancePath: instancePath + "/data/attemptId", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                          }
                          var valid1 = _errs8 === errors;
                        } else
                          var valid1 = !0;
                    }
                  }
                } else
                  return validate252.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate252.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate252.errors = vErrors, errors === 0;
}
function validate251(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate252(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate252.errors : vErrors.concat(validate252.errors), errors = vErrors.length), validate251.errors = vErrors, errors === 0;
}
var check66 = validate254;
function validate255(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate255.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate255.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "PLAYER:SELECT_MEDIA_FILE")
              return validate255.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:SELECT_MEDIA_FILE" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.fileIndex === void 0 && (missing1 = "fileIndex"))
                    return validate255.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (key1 !== "fileIndex") {
                        return validate255.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors && data1.fileIndex !== void 0) {
                      let data2 = data1.fileIndex, _errs7 = errors;
                      if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                        return validate255.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                      if (errors === _errs7 && typeof data2 == "number") {
                        if (data2 > 9007199254740991 || isNaN(data2))
                          return validate255.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                        if (data2 < 0 || isNaN(data2))
                          return validate255.errors = [{ instancePath: instancePath + "/data/fileIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                      }
                    }
                  }
                } else
                  return validate255.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate255.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate255.errors = vErrors, errors === 0;
}
function validate254(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate255(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate255.errors : vErrors.concat(validate255.errors), errors = vErrors.length), validate254.errors = vErrors, errors === 0;
}
var check67 = validate257;
function validate257(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate257.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.READY/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate257.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.READY/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:READY")
              return validate257.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.READY/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:READY" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.videoElement === void 0 && (missing1 = "videoElement"))
                    return validate257.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.READY/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "videoElement") {
                        return validate257.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.READY/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.videoElement !== void 0) {
                      let data2 = data1.videoElement;
                      if (!(data2 && typeof data2 == "object" && !Array.isArray(data2)))
                        return validate257.errors = [{ instancePath: instancePath + "/data/videoElement", schemaPath: "contract#/components/messages/PLAYER.READY/payload/properties/data/properties/videoElement/type", keyword: "type", params: { type: "object" } }], !1;
                    }
                  }
                } else
                  return validate257.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.READY/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate257.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.READY/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate257.errors = vErrors, errors === 0;
}
var check68 = validate258;
function validate258(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate258.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.REQUEST_READY/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate258.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.REQUEST_READY/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:REQUEST_READY")
              return validate258.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.REQUEST_READY/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:REQUEST_READY" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate258.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.REQUEST_READY/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate258.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.REQUEST_READY/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate258.errors = vErrors, errors === 0;
}
var check69 = validate259;
function validate259(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate259.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.OPEN_PLAYLIST/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate259.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.OPEN_PLAYLIST/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:OPEN_PLAYLIST")
              return validate259.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.OPEN_PLAYLIST/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:OPEN_PLAYLIST" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate259.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.OPEN_PLAYLIST/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate259.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.OPEN_PLAYLIST/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate259.errors = vErrors, errors === 0;
}
var check70 = validate260;
function validate260(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate260.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.CLOSE_PLAYLIST/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate260.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.CLOSE_PLAYLIST/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:CLOSE_PLAYLIST")
              return validate260.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.CLOSE_PLAYLIST/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:CLOSE_PLAYLIST" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate260.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.CLOSE_PLAYLIST/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate260.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.CLOSE_PLAYLIST/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate260.errors = vErrors, errors === 0;
}
var check71 = validate261;
var schema246 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "PLAYER:SET_PANEL" }, data: { type: "object", additionalProperties: !1, required: ["panel"], properties: { panel: { enum: ["playlist", "chapters", null] } } } } };
function validate261(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate261.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate261.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:SET_PANEL")
              return validate261.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:SET_PANEL" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.panel === void 0 && (missing1 = "panel"))
                    return validate261.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "panel") {
                        return validate261.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.panel !== void 0) {
                      let data2 = data1.panel;
                      if (!(data2 === "playlist" || data2 === "chapters" || data2 === null))
                        return validate261.errors = [{ instancePath: instancePath + "/data/panel", schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/properties/data/properties/panel/enum", keyword: "enum", params: { allowedValues: schema246.properties.data.properties.panel.enum } }], !1;
                    }
                  }
                } else
                  return validate261.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate261.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_PANEL/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate261.errors = vErrors, errors === 0;
}
var check72 = validate262;
var schema248 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "PLAYER:PANEL_CHANGED" }, data: { type: "object", additionalProperties: !1, required: ["panel"], properties: { panel: { enum: ["playlist", "chapters", null] } } } } };
function validate262(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate262.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate262.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:PANEL_CHANGED")
              return validate262.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:PANEL_CHANGED" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.panel === void 0 && (missing1 = "panel"))
                    return validate262.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "panel") {
                        return validate262.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.panel !== void 0) {
                      let data2 = data1.panel;
                      if (!(data2 === "playlist" || data2 === "chapters" || data2 === null))
                        return validate262.errors = [{ instancePath: instancePath + "/data/panel", schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/properties/data/properties/panel/enum", keyword: "enum", params: { allowedValues: schema248.properties.data.properties.panel.enum } }], !1;
                    }
                  }
                } else
                  return validate262.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate262.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.PANEL_CHANGED/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate262.errors = vErrors, errors === 0;
}
var check73 = validate263;
function validate263(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate263.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate263.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:REQUEST_SEEK")
              return validate263.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:REQUEST_SEEK" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.positionSeconds === void 0 && (missing1 = "positionSeconds"))
                    return validate263.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "positionSeconds") {
                        return validate263.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.positionSeconds !== void 0 && typeof data1.positionSeconds != "number")
                      return validate263.errors = [{ instancePath: instancePath + "/data/positionSeconds", schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/properties/data/properties/positionSeconds/type", keyword: "type", params: { type: "number" } }], !1;
                  }
                } else
                  return validate263.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate263.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.REQUEST_SEEK/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate263.errors = vErrors, errors === 0;
}
var check74 = validate264;
function validate264(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate264.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate264.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:POSITION_CHANGED")
              return validate264.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:POSITION_CHANGED" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.currentTime === void 0 && (missing1 = "currentTime") || data1.duration === void 0 && (missing1 = "duration"))
                    return validate264.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "currentTime" || key1 === "duration")) {
                        return validate264.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors) {
                      if (data1.currentTime !== void 0) {
                        let _errs7 = errors;
                        if (typeof data1.currentTime != "number")
                          return validate264.errors = [{ instancePath: instancePath + "/data/currentTime", schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/properties/data/properties/currentTime/type", keyword: "type", params: { type: "number" } }], !1;
                        var valid2 = _errs7 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2)
                        if (data1.duration !== void 0) {
                          let _errs9 = errors;
                          if (typeof data1.duration != "number")
                            return validate264.errors = [{ instancePath: instancePath + "/data/duration", schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/properties/data/properties/duration/type", keyword: "type", params: { type: "number" } }], !1;
                          var valid2 = _errs9 === errors;
                        } else
                          var valid2 = !0;
                    }
                  }
                } else
                  return validate264.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate264.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.POSITION_CHANGED/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate264.errors = vErrors, errors === 0;
}
var check75 = validate265;
function validate266(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate266.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate266.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "PLAYER:SET_AUDIO_TRACKS")
              return validate266.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:SET_AUDIO_TRACKS" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.tracks === void 0 && (missing1 = "tracks") || data1.activeIndex === void 0 && (missing1 = "activeIndex"))
                    return validate266.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (!(key1 === "tracks" || key1 === "activeIndex")) {
                        return validate266.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors) {
                      if (data1.tracks !== void 0) {
                        let data2 = data1.tracks, _errs6 = errors;
                        if (errors === _errs6)
                          if (Array.isArray(data2)) {
                            var valid2 = !0;
                            let len0 = data2.length;
                            for (let i0 = 0; i0 < len0; i0++) {
                              let data3 = data2[i0], _errs8 = errors;
                              if (!(data3 && typeof data3 == "object" && !Array.isArray(data3)))
                                return validate266.errors = [{ instancePath: instancePath + "/data/tracks/" + i0, schemaPath: "#/properties/data/properties/tracks/items/type", keyword: "type", params: { type: "object" } }], !1;
                              var valid2 = _errs8 === errors;
                              if (!valid2)
                                break;
                            }
                          } else
                            return validate266.errors = [{ instancePath: instancePath + "/data/tracks", schemaPath: "#/properties/data/properties/tracks/type", keyword: "type", params: { type: "array" } }], !1;
                        var valid1 = _errs6 === errors;
                      } else
                        var valid1 = !0;
                      if (valid1)
                        if (data1.activeIndex !== void 0) {
                          let data4 = data1.activeIndex, _errs10 = errors, _errs11 = errors;
                          if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4)))
                            return validate266.errors = [{ instancePath: instancePath + "/data/activeIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                          if (errors === _errs11 && typeof data4 == "number") {
                            if (data4 > 9007199254740991 || isNaN(data4))
                              return validate266.errors = [{ instancePath: instancePath + "/data/activeIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                            if (data4 < 0 || isNaN(data4))
                              return validate266.errors = [{ instancePath: instancePath + "/data/activeIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                          }
                          var valid1 = _errs10 === errors;
                        } else
                          var valid1 = !0;
                    }
                  }
                } else
                  return validate266.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate266.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate266.errors = vErrors, errors === 0;
}
function validate265(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate266(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate266.errors : vErrors.concat(validate266.errors), errors = vErrors.length), validate265.errors = vErrors, errors === 0;
}
var check76 = validate268;
function validate269(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate269.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate269.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.type !== void 0) {
            let _errs2 = errors;
            if (data.type !== "PLAYER:SELECT_AUDIO_TRACK")
              return validate269.errors = [{ instancePath: instancePath + "/type", schemaPath: "#/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:SELECT_AUDIO_TRACK" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0)
            if (data.data !== void 0) {
              let data1 = data.data, _errs3 = errors;
              if (errors === _errs3)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.trackIndex === void 0 && (missing1 = "trackIndex"))
                    return validate269.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs5 = errors;
                    for (let key1 in data1)
                      if (key1 !== "trackIndex") {
                        return validate269.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs5 === errors && data1.trackIndex !== void 0) {
                      let data2 = data1.trackIndex, _errs7 = errors;
                      if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                        return validate269.errors = [{ instancePath: instancePath + "/data/trackIndex", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                      if (errors === _errs7 && typeof data2 == "number") {
                        if (data2 > 9007199254740991 || isNaN(data2))
                          return validate269.errors = [{ instancePath: instancePath + "/data/trackIndex", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                        if (data2 < 0 || isNaN(data2))
                          return validate269.errors = [{ instancePath: instancePath + "/data/trackIndex", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                      }
                    }
                  }
                } else
                  return validate269.errors = [{ instancePath: instancePath + "/data", schemaPath: "#/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
        }
      }
    } else
      return validate269.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate269.errors = vErrors, errors === 0;
}
function validate268(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate269(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate269.errors : vErrors.concat(validate269.errors), errors = vErrors.length), validate268.errors = vErrors, errors === 0;
}
var check77 = validate271;
function validate271(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate271.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate271.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:SET_SUBTITLE_TRACKS")
              return validate271.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:SET_SUBTITLE_TRACKS" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.items === void 0 && (missing1 = "items"))
                    return validate271.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "items") {
                        return validate271.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.items !== void 0) {
                      let data2 = data1.items;
                      if (errors === errors)
                        if (Array.isArray(data2)) {
                          var valid3 = !0;
                          let len0 = data2.length;
                          for (let i0 = 0; i0 < len0; i0++) {
                            let data3 = data2[i0], _errs9 = errors;
                            if (!(data3 && typeof data3 == "object" && !Array.isArray(data3)))
                              return validate271.errors = [{ instancePath: instancePath + "/data/items/" + i0, schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/properties/data/properties/items/items/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid3 = _errs9 === errors;
                            if (!valid3)
                              break;
                          }
                        } else
                          return validate271.errors = [{ instancePath: instancePath + "/data/items", schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/properties/data/properties/items/type", keyword: "type", params: { type: "array" } }], !1;
                    }
                  }
                } else
                  return validate271.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate271.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_SUBTITLE_TRACKS/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate271.errors = vErrors, errors === 0;
}
var check78 = validate272;
function validate272(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate272.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate272.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:SELECT_SUBTITLE_TRACK")
              return validate272.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:SELECT_SUBTITLE_TRACK" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.key === void 0 && (missing1 = "key"))
                    return validate272.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "key") {
                        return validate272.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.key !== void 0 && typeof data1.key != "string")
                      return validate272.errors = [{ instancePath: instancePath + "/data/key", schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/properties/data/properties/key/type", keyword: "type", params: { type: "string" } }], !1;
                  }
                } else
                  return validate272.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate272.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SELECT_SUBTITLE_TRACK/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate272.errors = vErrors, errors === 0;
}
var check79 = validate273;
function validate273(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate273.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.TOGGLE_SUBTITLES/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate273.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.TOGGLE_SUBTITLES/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:TOGGLE_SUBTITLES")
              return validate273.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.TOGGLE_SUBTITLES/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:TOGGLE_SUBTITLES" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate273.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.TOGGLE_SUBTITLES/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate273.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.TOGGLE_SUBTITLES/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate273.errors = vErrors, errors === 0;
}
var check80 = validate274;
function validate274(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate274.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate274.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PLAYER:SET_SHARE_LINK")
              return validate274.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/properties/type/const", keyword: "const", params: { allowedValue: "PLAYER:SET_SHARE_LINK" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.url === void 0 && (missing1 = "url"))
                    return validate274.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "url") {
                        return validate274.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.url !== void 0 && typeof data1.url != "string")
                      return validate274.errors = [{ instancePath: instancePath + "/data/url", schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/properties/data/properties/url/type", keyword: "type", params: { type: "string" } }], !1;
                  }
                } else
                  return validate274.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate274.errors = [{ instancePath, schemaPath: "contract#/components/messages/PLAYER.SET_SHARE_LINK/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate274.errors = vErrors, errors === 0;
}
var check81 = validate275;
function validate275(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate275.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.RESET_TO_PICKER/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate275.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.RESET_TO_PICKER/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "APP:RESET_TO_PICKER")
              return validate275.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/APP.RESET_TO_PICKER/payload/properties/type/const", keyword: "const", params: { allowedValue: "APP:RESET_TO_PICKER" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate275.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.RESET_TO_PICKER/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate275.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.RESET_TO_PICKER/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate275.errors = vErrors, errors === 0;
}
var check82 = validate276;
function validate276(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate276.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.BACK_TO_PLAYLIST/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate276.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.BACK_TO_PLAYLIST/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "APP:BACK_TO_PLAYLIST")
              return validate276.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/APP.BACK_TO_PLAYLIST/payload/properties/type/const", keyword: "const", params: { allowedValue: "APP:BACK_TO_PLAYLIST" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate276.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.BACK_TO_PLAYLIST/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate276.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.BACK_TO_PLAYLIST/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate276.errors = vErrors, errors === 0;
}
var check83 = validate277;
function validate277(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate277.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.RETRY_PLAYBACK/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate277.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.RETRY_PLAYBACK/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "APP:RETRY_PLAYBACK")
              return validate277.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/APP.RETRY_PLAYBACK/payload/properties/type/const", keyword: "const", params: { allowedValue: "APP:RETRY_PLAYBACK" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let _errs4 = errors;
              if (data.data !== null)
                return validate277.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.RETRY_PLAYBACK/payload/properties/data/type", keyword: "type", params: { type: "null" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate277.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.RETRY_PLAYBACK/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate277.errors = vErrors, errors === 0;
}
var check84 = validate278;
function validate278(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate278.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.SIGNAL/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate278.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.SIGNAL/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "APP:SIGNAL")
              return validate278.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/type/const", keyword: "const", params: { allowedValue: "APP:SIGNAL" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors, _errs5 = errors, valid2 = !0, _errs6 = errors;
              if (errors === _errs6)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.ask === void 0 && (missing1 = "ask")) {
                    let err0 = {};
                    vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
                  }
                } else {
                  let err1 = {};
                  vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
                }
              var _valid0 = _errs6 === errors;
              errors = _errs5, vErrors !== null && (_errs5 ? vErrors.length = _errs5 : vErrors = null);
              let ifClause0;
              if (_valid0) {
                let _errs8 = errors;
                if (errors === _errs8)
                  if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                    let missing2;
                    if (data1.ask === void 0 && (missing2 = "ask") || data1.answer === void 0 && (missing2 = "answer"))
                      return validate278.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/then/required", keyword: "required", params: { missingProperty: missing2 } }], !1;
                    {
                      let _errs10 = errors;
                      for (let key1 in data1)
                        if (!(key1 === "ask" || key1 === "answer")) {
                          return validate278.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/then/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                          break;
                        }
                      if (_errs10 === errors) {
                        if (data1.ask !== void 0) {
                          let _errs11 = errors;
                          if (data1.ask !== "APP:PLAY_AWAITS_FORECAST")
                            return validate278.errors = [{ instancePath: instancePath + "/data/ask", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/then/properties/ask/const", keyword: "const", params: { allowedValue: "APP:PLAY_AWAITS_FORECAST" } }], !1;
                          var valid3 = _errs11 === errors;
                        } else
                          var valid3 = !0;
                        if (valid3)
                          if (data1.answer !== void 0) {
                            let _errs12 = errors;
                            if (typeof data1.answer != "boolean")
                              return validate278.errors = [{ instancePath: instancePath + "/data/answer", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/then/properties/answer/type", keyword: "type", params: { type: "boolean" } }], !1;
                            var valid3 = _errs12 === errors;
                          } else
                            var valid3 = !0;
                      }
                    }
                  } else
                    return validate278.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/then/type", keyword: "type", params: { type: "object" } }], !1;
                var _valid0 = _errs8 === errors;
                valid2 = _valid0, ifClause0 = "then";
              } else {
                let _errs14 = errors;
                if (errors === _errs14)
                  if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                    let missing3;
                    if (data1.event === void 0 && (missing3 = "event") || data1.context === void 0 && (missing3 = "context"))
                      return validate278.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/else/required", keyword: "required", params: { missingProperty: missing3 } }], !1;
                    {
                      let _errs16 = errors;
                      for (let key2 in data1)
                        if (!(key2 === "event" || key2 === "context")) {
                          return validate278.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/else/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                          break;
                        }
                      if (_errs16 === errors) {
                        if (data1.event !== void 0) {
                          let _errs17 = errors;
                          if (typeof data1.event != "string")
                            return validate278.errors = [{ instancePath: instancePath + "/data/event", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/else/properties/event/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid4 = _errs17 === errors;
                        } else
                          var valid4 = !0;
                        if (valid4)
                          if (data1.context !== void 0) {
                            let data5 = data1.context, _errs19 = errors;
                            if (!(data5 && typeof data5 == "object" && !Array.isArray(data5)))
                              return validate278.errors = [{ instancePath: instancePath + "/data/context", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/else/properties/context/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid4 = _errs19 === errors;
                          } else
                            var valid4 = !0;
                      }
                    }
                  } else
                    return validate278.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/else/type", keyword: "type", params: { type: "object" } }], !1;
                var _valid0 = _errs14 === errors;
                valid2 = _valid0, ifClause0 = "else";
              }
              if (!valid2) {
                let err2 = { instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/APP.SIGNAL/payload/properties/data/if", keyword: "if", params: { failingKeyword: ifClause0 } };
                return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate278.errors = vErrors, !1;
              }
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate278.errors = [{ instancePath, schemaPath: "contract#/components/messages/APP.SIGNAL/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate278.errors = vErrors, errors === 0;
}
var check85 = validate279;
function validate279(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate279.errors = [{ instancePath, schemaPath: "contract#/components/messages/session.gone/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate279.errors = [{ instancePath, schemaPath: "contract#/components/messages/session.gone/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "session:gone")
              return validate279.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/session.gone/payload/properties/type/const", keyword: "const", params: { allowedValue: "session:gone" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let missing1;
                  if (data1.sessionId === void 0 && (missing1 = "sessionId"))
                    return validate279.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/session.gone/payload/properties/data/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                  {
                    let _errs6 = errors;
                    for (let key1 in data1)
                      if (key1 !== "sessionId") {
                        return validate279.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/session.gone/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                        break;
                      }
                    if (_errs6 === errors && data1.sessionId !== void 0 && typeof data1.sessionId != "string")
                      return validate279.errors = [{ instancePath: instancePath + "/data/sessionId", schemaPath: "contract#/components/messages/session.gone/payload/properties/data/properties/sessionId/type", keyword: "type", params: { type: "string" } }], !1;
                  }
                } else
                  return validate279.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/session.gone/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate279.errors = [{ instancePath, schemaPath: "contract#/components/messages/session.gone/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate279.errors = vErrors, errors === 0;
}
var check86 = validate280;
var schema278 = { type: "object", additionalProperties: !1, required: ["type", "data"], properties: { type: { const: "PROXY:MEASURED" }, data: { type: "object", additionalProperties: !1, properties: { downloadStats: { type: ["object", "null"] }, transcodeProgress: { type: ["object", "null"] }, playbackReadiness: { type: ["object", "null"] }, bufferLimitSeconds: { type: ["number", "null"] } } } } };
function validate280(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.type === void 0 && (missing0 = "type") || data.data === void 0 && (missing0 = "data"))
        return validate280.errors = [{ instancePath, schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (!(key0 === "type" || key0 === "data")) {
            return validate280.errors = [{ instancePath, schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors) {
          if (data.type !== void 0) {
            let _errs3 = errors;
            if (data.type !== "PROXY:MEASURED")
              return validate280.errors = [{ instancePath: instancePath + "/type", schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/properties/type/const", keyword: "const", params: { allowedValue: "PROXY:MEASURED" } }], !1;
            var valid1 = _errs3 === errors;
          } else
            var valid1 = !0;
          if (valid1)
            if (data.data !== void 0) {
              let data1 = data.data, _errs4 = errors;
              if (errors === _errs4)
                if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                  let _errs6 = errors;
                  for (let key1 in data1)
                    if (!(key1 === "downloadStats" || key1 === "transcodeProgress" || key1 === "playbackReadiness" || key1 === "bufferLimitSeconds")) {
                      return validate280.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/properties/data/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                      break;
                    }
                  if (_errs6 === errors) {
                    if (data1.downloadStats !== void 0) {
                      let data2 = data1.downloadStats, _errs7 = errors;
                      if (!(data2 && typeof data2 == "object" && !Array.isArray(data2)) && data2 !== null)
                        return validate280.errors = [{ instancePath: instancePath + "/data/downloadStats", schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/properties/data/properties/downloadStats/type", keyword: "type", params: { type: schema278.properties.data.properties.downloadStats.type } }], !1;
                      var valid2 = _errs7 === errors;
                    } else
                      var valid2 = !0;
                    if (valid2) {
                      if (data1.transcodeProgress !== void 0) {
                        let data3 = data1.transcodeProgress, _errs9 = errors;
                        if (!(data3 && typeof data3 == "object" && !Array.isArray(data3)) && data3 !== null)
                          return validate280.errors = [{ instancePath: instancePath + "/data/transcodeProgress", schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/properties/data/properties/transcodeProgress/type", keyword: "type", params: { type: schema278.properties.data.properties.transcodeProgress.type } }], !1;
                        var valid2 = _errs9 === errors;
                      } else
                        var valid2 = !0;
                      if (valid2) {
                        if (data1.playbackReadiness !== void 0) {
                          let data4 = data1.playbackReadiness, _errs11 = errors;
                          if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)) && data4 !== null)
                            return validate280.errors = [{ instancePath: instancePath + "/data/playbackReadiness", schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/properties/data/properties/playbackReadiness/type", keyword: "type", params: { type: schema278.properties.data.properties.playbackReadiness.type } }], !1;
                          var valid2 = _errs11 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2)
                          if (data1.bufferLimitSeconds !== void 0) {
                            let data5 = data1.bufferLimitSeconds, _errs13 = errors;
                            if (typeof data5 != "number" && data5 !== null)
                              return validate280.errors = [{ instancePath: instancePath + "/data/bufferLimitSeconds", schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/properties/data/properties/bufferLimitSeconds/type", keyword: "type", params: { type: schema278.properties.data.properties.bufferLimitSeconds.type } }], !1;
                            var valid2 = _errs13 === errors;
                          } else
                            var valid2 = !0;
                      }
                    }
                  }
                } else
                  return validate280.errors = [{ instancePath: instancePath + "/data", schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/properties/data/type", keyword: "type", params: { type: "object" } }], !1;
              var valid1 = _errs4 === errors;
            } else
              var valid1 = !0;
        }
      }
    } else
      return validate280.errors = [{ instancePath, schemaPath: "contract#/components/messages/PROXY.MEASURED/payload/type", keyword: "type", params: { type: "object" } }], !1;
  return validate280.errors = vErrors, errors === 0;
}
var check87 = validate281;
function validate282(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.infoHash === void 0 && (missing0 = "infoHash") || data.name === void 0 && (missing0 = "name") || data.pieceLength === void 0 && (missing0 = "pieceLength") || data.files === void 0 && (missing0 = "files"))
        return validate282.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "infoHash" || key0 === "name" || key0 === "pieceLength" || key0 === "files")) {
            return validate282.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.infoHash !== void 0) {
            let _errs2 = errors;
            if (typeof data.infoHash != "string")
              return validate282.errors = [{ instancePath: instancePath + "/infoHash", schemaPath: "#/properties/infoHash/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.name !== void 0) {
              let _errs4 = errors;
              if (typeof data.name != "string")
                return validate282.errors = [{ instancePath: instancePath + "/name", schemaPath: "#/properties/name/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.pieceLength !== void 0) {
                let data2 = data.pieceLength, _errs6 = errors, _errs7 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                  return validate282.errors = [{ instancePath: instancePath + "/pieceLength", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                if (errors === _errs7 && typeof data2 == "number") {
                  if (data2 > 9007199254740991 || isNaN(data2))
                    return validate282.errors = [{ instancePath: instancePath + "/pieceLength", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                  if (data2 < 0 || isNaN(data2))
                    return validate282.errors = [{ instancePath: instancePath + "/pieceLength", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                }
                var valid0 = _errs6 === errors;
              } else
                var valid0 = !0;
              if (valid0)
                if (data.files !== void 0) {
                  let data3 = data.files, _errs9 = errors;
                  if (errors === _errs9)
                    if (Array.isArray(data3)) {
                      var valid2 = !0;
                      let len0 = data3.length;
                      for (let i0 = 0; i0 < len0; i0++) {
                        let data4 = data3[i0], _errs11 = errors;
                        if (errors === _errs11)
                          if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
                            let missing1;
                            if (data4.index === void 0 && (missing1 = "index") || data4.name === void 0 && (missing1 = "name") || data4.path === void 0 && (missing1 = "path") || data4.length === void 0 && (missing1 = "length") || data4.offset === void 0 && (missing1 = "offset"))
                              return validate282.errors = [{ instancePath: instancePath + "/files/" + i0, schemaPath: "#/properties/files/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                            {
                              let _errs13 = errors;
                              for (let key1 in data4)
                                if (!(key1 === "index" || key1 === "name" || key1 === "path" || key1 === "length" || key1 === "offset")) {
                                  return validate282.errors = [{ instancePath: instancePath + "/files/" + i0, schemaPath: "#/properties/files/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                  break;
                                }
                              if (_errs13 === errors) {
                                if (data4.index !== void 0) {
                                  let data5 = data4.index, _errs14 = errors, _errs15 = errors;
                                  if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5)))
                                    return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/index", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                  if (errors === _errs15 && typeof data5 == "number") {
                                    if (data5 > 9007199254740991 || isNaN(data5))
                                      return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/index", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                    if (data5 < 0 || isNaN(data5))
                                      return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/index", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                  }
                                  var valid3 = _errs14 === errors;
                                } else
                                  var valid3 = !0;
                                if (valid3) {
                                  if (data4.name !== void 0) {
                                    let _errs17 = errors;
                                    if (typeof data4.name != "string")
                                      return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/name", schemaPath: "#/properties/files/items/properties/name/type", keyword: "type", params: { type: "string" } }], !1;
                                    var valid3 = _errs17 === errors;
                                  } else
                                    var valid3 = !0;
                                  if (valid3) {
                                    if (data4.path !== void 0) {
                                      let _errs19 = errors;
                                      if (typeof data4.path != "string")
                                        return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/path", schemaPath: "#/properties/files/items/properties/path/type", keyword: "type", params: { type: "string" } }], !1;
                                      var valid3 = _errs19 === errors;
                                    } else
                                      var valid3 = !0;
                                    if (valid3) {
                                      if (data4.length !== void 0) {
                                        let data8 = data4.length, _errs21 = errors, _errs22 = errors;
                                        if (!(typeof data8 == "number" && !(data8 % 1) && !isNaN(data8)))
                                          return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/length", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                        if (errors === _errs22 && typeof data8 == "number") {
                                          if (data8 > 9007199254740991 || isNaN(data8))
                                            return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/length", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                          if (data8 < 0 || isNaN(data8))
                                            return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/length", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                        }
                                        var valid3 = _errs21 === errors;
                                      } else
                                        var valid3 = !0;
                                      if (valid3)
                                        if (data4.offset !== void 0) {
                                          let data9 = data4.offset, _errs24 = errors, _errs25 = errors;
                                          if (!(typeof data9 == "number" && !(data9 % 1) && !isNaN(data9)))
                                            return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/offset", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                          if (errors === _errs25 && typeof data9 == "number") {
                                            if (data9 > 9007199254740991 || isNaN(data9))
                                              return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/offset", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                            if (data9 < 0 || isNaN(data9))
                                              return validate282.errors = [{ instancePath: instancePath + "/files/" + i0 + "/offset", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                          }
                                          var valid3 = _errs24 === errors;
                                        } else
                                          var valid3 = !0;
                                    }
                                  }
                                }
                              }
                            }
                          } else
                            return validate282.errors = [{ instancePath: instancePath + "/files/" + i0, schemaPath: "#/properties/files/items/type", keyword: "type", params: { type: "object" } }], !1;
                        var valid2 = _errs11 === errors;
                        if (!valid2)
                          break;
                      }
                    } else
                      return validate282.errors = [{ instancePath: instancePath + "/files", schemaPath: "#/properties/files/type", keyword: "type", params: { type: "array" } }], !1;
                  var valid0 = _errs9 === errors;
                } else
                  var valid0 = !0;
            }
          }
        }
      }
    } else
      return validate282.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate282.errors = vErrors, errors === 0;
}
function validate281(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate282(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate282.errors : vErrors.concat(validate282.errors), errors = vErrors.length), validate281.errors = vErrors, errors === 0;
}
var check88 = validate284;
var schema286 = { type: "object", additionalProperties: !1, required: ["capture", "checkpoint", "page", "phase", "version", "producer", "incarnation", "event", "sequence", "highWater", "at", "epoch"], properties: { capture: { type: "string", pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" }, checkpoint: { type: "string", pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" }, page: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, phase: { enum: ["start", "sample", "end"] }, scope: { type: "object", additionalProperties: !1, required: ["action", "revision", "consumer", "generation", "seekId", "request"], properties: { action: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, revision: { type: "integer", minimum: 0, maximum: 9007199254740991 }, consumer: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, generation: { anyOf: [{ type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, { type: "integer", minimum: 0, maximum: 9007199254740991 }] }, seekId: { anyOf: [{ type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, { type: "null" }] }, request: { anyOf: [{ type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, { type: "integer", minimum: 0, maximum: 9007199254740991 }] } } }, version: { const: 2 }, producer: { const: "worker" }, incarnation: { type: "string", pattern: "^[A-Za-z0-9_-]+$", maxLength: 128 }, event: { const: "capture-checkpoint" }, sequence: { type: "integer", minimum: 1, maximum: 9007199254740991 }, highWater: { type: "integer", minimum: 1, maximum: 9007199254740991 }, at: { type: "number", minimum: 0 }, epoch: { type: "string", pattern: "^\\d{1,16}(?:\\.\\d{1,6})?$" } }, allOf: [{ if: { required: ["phase"], properties: { phase: { const: "sample" } } }, then: { required: ["scope"] } }, { if: { required: ["phase"], properties: { phase: { enum: ["start", "end"] } } }, then: { not: { required: ["scope"] } } }] }, pattern22 = new RegExp("^\\d{1,16}(?:\\.\\d{1,6})?$", "u");
function validate284(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs0 = errors, _errs2 = errors, _errs3 = errors, valid2 = !0, _errs4 = errors;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    let missing0;
    if (data.phase === void 0 && (missing0 = "phase")) {
      let err0 = {};
      vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
    } else if (data.phase !== void 0 && data.phase !== "sample") {
      let err1 = {};
      vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++;
    }
  }
  var _valid0 = _errs4 === errors;
  if (errors = _errs3, vErrors !== null && (_errs3 ? vErrors.length = _errs3 : vErrors = null), _valid0) {
    let _errs6 = errors;
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing1;
      if (data.scope === void 0 && (missing1 = "scope"))
        return validate284.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/allOf/0/then/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
    }
    var _valid0 = _errs6 === errors;
    valid2 = _valid0;
  }
  if (!valid2) {
    let err2 = { instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/allOf/0/if", keyword: "if", params: { failingKeyword: "then" } };
    return vErrors === null ? vErrors = [err2] : vErrors.push(err2), errors++, validate284.errors = vErrors, !1;
  }
  var valid1 = _errs2 === errors;
  if (valid1) {
    let _errs7 = errors, _errs8 = errors, valid4 = !0, _errs9 = errors;
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing2;
      if (data.phase === void 0 && (missing2 = "phase")) {
        let err3 = {};
        vErrors === null ? vErrors = [err3] : vErrors.push(err3), errors++;
      } else if (data.phase !== void 0) {
        let data1 = data.phase;
        if (!(data1 === "start" || data1 === "end")) {
          let err4 = {};
          vErrors === null ? vErrors = [err4] : vErrors.push(err4), errors++;
        }
      }
    }
    var _valid1 = _errs9 === errors;
    if (errors = _errs8, vErrors !== null && (_errs8 ? vErrors.length = _errs8 : vErrors = null), _valid1) {
      let _errs11 = errors, _errs12 = errors, _errs13 = errors;
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing3;
        if (data.scope === void 0 && (missing3 = "scope")) {
          let err5 = {};
          vErrors === null ? vErrors = [err5] : vErrors.push(err5), errors++;
        }
      }
      var valid6 = _errs13 === errors;
      if (valid6)
        return validate284.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/allOf/1/then/not", keyword: "not", params: {} }], !1;
      errors = _errs12, vErrors !== null && (_errs12 ? vErrors.length = _errs12 : vErrors = null);
      var _valid1 = _errs11 === errors;
      valid4 = _valid1;
    }
    if (!valid4) {
      let err6 = { instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/allOf/1/if", keyword: "if", params: { failingKeyword: "then" } };
      return vErrors === null ? vErrors = [err6] : vErrors.push(err6), errors++, validate284.errors = vErrors, !1;
    }
    var valid1 = _errs7 === errors;
  }
  if (errors === _errs0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing4;
      if (data.capture === void 0 && (missing4 = "capture") || data.checkpoint === void 0 && (missing4 = "checkpoint") || data.page === void 0 && (missing4 = "page") || data.phase === void 0 && (missing4 = "phase") || data.version === void 0 && (missing4 = "version") || data.producer === void 0 && (missing4 = "producer") || data.incarnation === void 0 && (missing4 = "incarnation") || data.event === void 0 && (missing4 = "event") || data.sequence === void 0 && (missing4 = "sequence") || data.highWater === void 0 && (missing4 = "highWater") || data.at === void 0 && (missing4 = "at") || data.epoch === void 0 && (missing4 = "epoch"))
        return validate284.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/required", keyword: "required", params: { missingProperty: missing4 } }], !1;
      {
        let _errs14 = errors;
        for (let key0 in data)
          if (!func8.call(schema286.properties, key0)) {
            return validate284.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs14 === errors) {
          if (data.capture !== void 0) {
            let data2 = data.capture, _errs15 = errors;
            if (errors === _errs15)
              if (typeof data2 == "string") {
                if (!pattern4.test(data2))
                  return validate284.errors = [{ instancePath: instancePath + "/capture", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/capture/pattern", keyword: "pattern", params: { pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" } }], !1;
              } else
                return validate284.errors = [{ instancePath: instancePath + "/capture", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/capture/type", keyword: "type", params: { type: "string" } }], !1;
            var valid7 = _errs15 === errors;
          } else
            var valid7 = !0;
          if (valid7) {
            if (data.checkpoint !== void 0) {
              let data3 = data.checkpoint, _errs17 = errors;
              if (errors === _errs17)
                if (typeof data3 == "string") {
                  if (!pattern4.test(data3))
                    return validate284.errors = [{ instancePath: instancePath + "/checkpoint", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/checkpoint/pattern", keyword: "pattern", params: { pattern: "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" } }], !1;
                } else
                  return validate284.errors = [{ instancePath: instancePath + "/checkpoint", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/checkpoint/type", keyword: "type", params: { type: "string" } }], !1;
              var valid7 = _errs17 === errors;
            } else
              var valid7 = !0;
            if (valid7) {
              if (data.page !== void 0) {
                let data4 = data.page, _errs19 = errors;
                if (errors === _errs19)
                  if (typeof data4 == "string") {
                    if (func2(data4) > 128)
                      return validate284.errors = [{ instancePath: instancePath + "/page", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/page/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                    if (!pattern6.test(data4))
                      return validate284.errors = [{ instancePath: instancePath + "/page", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/page/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } }], !1;
                  } else
                    return validate284.errors = [{ instancePath: instancePath + "/page", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/page/type", keyword: "type", params: { type: "string" } }], !1;
                var valid7 = _errs19 === errors;
              } else
                var valid7 = !0;
              if (valid7) {
                if (data.phase !== void 0) {
                  let data5 = data.phase, _errs21 = errors;
                  if (!(data5 === "start" || data5 === "sample" || data5 === "end"))
                    return validate284.errors = [{ instancePath: instancePath + "/phase", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/phase/enum", keyword: "enum", params: { allowedValues: schema286.properties.phase.enum } }], !1;
                  var valid7 = _errs21 === errors;
                } else
                  var valid7 = !0;
                if (valid7) {
                  if (data.scope !== void 0) {
                    let data6 = data.scope, _errs22 = errors;
                    if (errors === _errs22)
                      if (data6 && typeof data6 == "object" && !Array.isArray(data6)) {
                        let missing5;
                        if (data6.action === void 0 && (missing5 = "action") || data6.revision === void 0 && (missing5 = "revision") || data6.consumer === void 0 && (missing5 = "consumer") || data6.generation === void 0 && (missing5 = "generation") || data6.seekId === void 0 && (missing5 = "seekId") || data6.request === void 0 && (missing5 = "request"))
                          return validate284.errors = [{ instancePath: instancePath + "/scope", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/required", keyword: "required", params: { missingProperty: missing5 } }], !1;
                        {
                          let _errs24 = errors;
                          for (let key1 in data6)
                            if (!(key1 === "action" || key1 === "revision" || key1 === "consumer" || key1 === "generation" || key1 === "seekId" || key1 === "request")) {
                              return validate284.errors = [{ instancePath: instancePath + "/scope", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                              break;
                            }
                          if (_errs24 === errors) {
                            if (data6.action !== void 0) {
                              let data7 = data6.action, _errs25 = errors;
                              if (errors === _errs25)
                                if (typeof data7 == "string") {
                                  if (func2(data7) > 128)
                                    return validate284.errors = [{ instancePath: instancePath + "/scope/action", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/action/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                                  if (!pattern6.test(data7))
                                    return validate284.errors = [{ instancePath: instancePath + "/scope/action", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/action/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } }], !1;
                                } else
                                  return validate284.errors = [{ instancePath: instancePath + "/scope/action", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/action/type", keyword: "type", params: { type: "string" } }], !1;
                              var valid8 = _errs25 === errors;
                            } else
                              var valid8 = !0;
                            if (valid8) {
                              if (data6.revision !== void 0) {
                                let data8 = data6.revision, _errs27 = errors;
                                if (!(typeof data8 == "number" && !(data8 % 1) && !isNaN(data8)))
                                  return validate284.errors = [{ instancePath: instancePath + "/scope/revision", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/revision/type", keyword: "type", params: { type: "integer" } }], !1;
                                if (errors === _errs27 && typeof data8 == "number") {
                                  if (data8 > 9007199254740991 || isNaN(data8))
                                    return validate284.errors = [{ instancePath: instancePath + "/scope/revision", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/revision/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                  if (data8 < 0 || isNaN(data8))
                                    return validate284.errors = [{ instancePath: instancePath + "/scope/revision", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/revision/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                }
                                var valid8 = _errs27 === errors;
                              } else
                                var valid8 = !0;
                              if (valid8) {
                                if (data6.consumer !== void 0) {
                                  let data9 = data6.consumer, _errs29 = errors;
                                  if (errors === _errs29)
                                    if (typeof data9 == "string") {
                                      if (func2(data9) > 128)
                                        return validate284.errors = [{ instancePath: instancePath + "/scope/consumer", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/consumer/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                                      if (!pattern6.test(data9))
                                        return validate284.errors = [{ instancePath: instancePath + "/scope/consumer", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/consumer/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } }], !1;
                                    } else
                                      return validate284.errors = [{ instancePath: instancePath + "/scope/consumer", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/consumer/type", keyword: "type", params: { type: "string" } }], !1;
                                  var valid8 = _errs29 === errors;
                                } else
                                  var valid8 = !0;
                                if (valid8) {
                                  if (data6.generation !== void 0) {
                                    let data10 = data6.generation, _errs31 = errors, _errs32 = errors, valid9 = !1, _errs33 = errors;
                                    if (errors === _errs33)
                                      if (typeof data10 == "string") {
                                        if (func2(data10) > 128) {
                                          let err7 = { instancePath: instancePath + "/scope/generation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/generation/anyOf/0/maxLength", keyword: "maxLength", params: { limit: 128 } };
                                          vErrors === null ? vErrors = [err7] : vErrors.push(err7), errors++;
                                        } else if (!pattern6.test(data10)) {
                                          let err8 = { instancePath: instancePath + "/scope/generation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/generation/anyOf/0/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } };
                                          vErrors === null ? vErrors = [err8] : vErrors.push(err8), errors++;
                                        }
                                      } else {
                                        let err9 = { instancePath: instancePath + "/scope/generation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/generation/anyOf/0/type", keyword: "type", params: { type: "string" } };
                                        vErrors === null ? vErrors = [err9] : vErrors.push(err9), errors++;
                                      }
                                    var _valid2 = _errs33 === errors;
                                    if (valid9 = valid9 || _valid2, !valid9) {
                                      let _errs35 = errors;
                                      if (!(typeof data10 == "number" && !(data10 % 1) && !isNaN(data10))) {
                                        let err10 = { instancePath: instancePath + "/scope/generation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/generation/anyOf/1/type", keyword: "type", params: { type: "integer" } };
                                        vErrors === null ? vErrors = [err10] : vErrors.push(err10), errors++;
                                      }
                                      if (errors === _errs35 && typeof data10 == "number") {
                                        if (data10 > 9007199254740991 || isNaN(data10)) {
                                          let err11 = { instancePath: instancePath + "/scope/generation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/generation/anyOf/1/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } };
                                          vErrors === null ? vErrors = [err11] : vErrors.push(err11), errors++;
                                        } else if (data10 < 0 || isNaN(data10)) {
                                          let err12 = { instancePath: instancePath + "/scope/generation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/generation/anyOf/1/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                          vErrors === null ? vErrors = [err12] : vErrors.push(err12), errors++;
                                        }
                                      }
                                      var _valid2 = _errs35 === errors;
                                      valid9 = valid9 || _valid2;
                                    }
                                    if (valid9)
                                      errors = _errs32, vErrors !== null && (_errs32 ? vErrors.length = _errs32 : vErrors = null);
                                    else {
                                      let err13 = { instancePath: instancePath + "/scope/generation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/generation/anyOf", keyword: "anyOf", params: {} };
                                      return vErrors === null ? vErrors = [err13] : vErrors.push(err13), errors++, validate284.errors = vErrors, !1;
                                    }
                                    var valid8 = _errs31 === errors;
                                  } else
                                    var valid8 = !0;
                                  if (valid8) {
                                    if (data6.seekId !== void 0) {
                                      let data11 = data6.seekId, _errs37 = errors, _errs38 = errors, valid10 = !1, _errs39 = errors;
                                      if (errors === _errs39)
                                        if (typeof data11 == "string") {
                                          if (func2(data11) > 128) {
                                            let err14 = { instancePath: instancePath + "/scope/seekId", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/seekId/anyOf/0/maxLength", keyword: "maxLength", params: { limit: 128 } };
                                            vErrors === null ? vErrors = [err14] : vErrors.push(err14), errors++;
                                          } else if (!pattern6.test(data11)) {
                                            let err15 = { instancePath: instancePath + "/scope/seekId", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/seekId/anyOf/0/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } };
                                            vErrors === null ? vErrors = [err15] : vErrors.push(err15), errors++;
                                          }
                                        } else {
                                          let err16 = { instancePath: instancePath + "/scope/seekId", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/seekId/anyOf/0/type", keyword: "type", params: { type: "string" } };
                                          vErrors === null ? vErrors = [err16] : vErrors.push(err16), errors++;
                                        }
                                      var _valid3 = _errs39 === errors;
                                      if (valid10 = valid10 || _valid3, !valid10) {
                                        let _errs41 = errors;
                                        if (data11 !== null) {
                                          let err17 = { instancePath: instancePath + "/scope/seekId", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/seekId/anyOf/1/type", keyword: "type", params: { type: "null" } };
                                          vErrors === null ? vErrors = [err17] : vErrors.push(err17), errors++;
                                        }
                                        var _valid3 = _errs41 === errors;
                                        valid10 = valid10 || _valid3;
                                      }
                                      if (valid10)
                                        errors = _errs38, vErrors !== null && (_errs38 ? vErrors.length = _errs38 : vErrors = null);
                                      else {
                                        let err18 = { instancePath: instancePath + "/scope/seekId", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/seekId/anyOf", keyword: "anyOf", params: {} };
                                        return vErrors === null ? vErrors = [err18] : vErrors.push(err18), errors++, validate284.errors = vErrors, !1;
                                      }
                                      var valid8 = _errs37 === errors;
                                    } else
                                      var valid8 = !0;
                                    if (valid8)
                                      if (data6.request !== void 0) {
                                        let data12 = data6.request, _errs43 = errors, _errs44 = errors, valid11 = !1, _errs45 = errors;
                                        if (errors === _errs45)
                                          if (typeof data12 == "string") {
                                            if (func2(data12) > 128) {
                                              let err19 = { instancePath: instancePath + "/scope/request", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/request/anyOf/0/maxLength", keyword: "maxLength", params: { limit: 128 } };
                                              vErrors === null ? vErrors = [err19] : vErrors.push(err19), errors++;
                                            } else if (!pattern6.test(data12)) {
                                              let err20 = { instancePath: instancePath + "/scope/request", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/request/anyOf/0/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } };
                                              vErrors === null ? vErrors = [err20] : vErrors.push(err20), errors++;
                                            }
                                          } else {
                                            let err21 = { instancePath: instancePath + "/scope/request", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/request/anyOf/0/type", keyword: "type", params: { type: "string" } };
                                            vErrors === null ? vErrors = [err21] : vErrors.push(err21), errors++;
                                          }
                                        var _valid4 = _errs45 === errors;
                                        if (valid11 = valid11 || _valid4, !valid11) {
                                          let _errs47 = errors;
                                          if (!(typeof data12 == "number" && !(data12 % 1) && !isNaN(data12))) {
                                            let err22 = { instancePath: instancePath + "/scope/request", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/request/anyOf/1/type", keyword: "type", params: { type: "integer" } };
                                            vErrors === null ? vErrors = [err22] : vErrors.push(err22), errors++;
                                          }
                                          if (errors === _errs47 && typeof data12 == "number") {
                                            if (data12 > 9007199254740991 || isNaN(data12)) {
                                              let err23 = { instancePath: instancePath + "/scope/request", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/request/anyOf/1/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } };
                                              vErrors === null ? vErrors = [err23] : vErrors.push(err23), errors++;
                                            } else if (data12 < 0 || isNaN(data12)) {
                                              let err24 = { instancePath: instancePath + "/scope/request", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/request/anyOf/1/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } };
                                              vErrors === null ? vErrors = [err24] : vErrors.push(err24), errors++;
                                            }
                                          }
                                          var _valid4 = _errs47 === errors;
                                          valid11 = valid11 || _valid4;
                                        }
                                        if (valid11)
                                          errors = _errs44, vErrors !== null && (_errs44 ? vErrors.length = _errs44 : vErrors = null);
                                        else {
                                          let err25 = { instancePath: instancePath + "/scope/request", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/properties/request/anyOf", keyword: "anyOf", params: {} };
                                          return vErrors === null ? vErrors = [err25] : vErrors.push(err25), errors++, validate284.errors = vErrors, !1;
                                        }
                                        var valid8 = _errs43 === errors;
                                      } else
                                        var valid8 = !0;
                                  }
                                }
                              }
                            }
                          }
                        }
                      } else
                        return validate284.errors = [{ instancePath: instancePath + "/scope", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/scope/type", keyword: "type", params: { type: "object" } }], !1;
                    var valid7 = _errs22 === errors;
                  } else
                    var valid7 = !0;
                  if (valid7) {
                    if (data.version !== void 0) {
                      let _errs49 = errors;
                      if (data.version !== 2)
                        return validate284.errors = [{ instancePath: instancePath + "/version", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/version/const", keyword: "const", params: { allowedValue: 2 } }], !1;
                      var valid7 = _errs49 === errors;
                    } else
                      var valid7 = !0;
                    if (valid7) {
                      if (data.producer !== void 0) {
                        let _errs50 = errors;
                        if (data.producer !== "worker")
                          return validate284.errors = [{ instancePath: instancePath + "/producer", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/producer/const", keyword: "const", params: { allowedValue: "worker" } }], !1;
                        var valid7 = _errs50 === errors;
                      } else
                        var valid7 = !0;
                      if (valid7) {
                        if (data.incarnation !== void 0) {
                          let data15 = data.incarnation, _errs51 = errors;
                          if (errors === _errs51)
                            if (typeof data15 == "string") {
                              if (func2(data15) > 128)
                                return validate284.errors = [{ instancePath: instancePath + "/incarnation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/incarnation/maxLength", keyword: "maxLength", params: { limit: 128 } }], !1;
                              if (!pattern6.test(data15))
                                return validate284.errors = [{ instancePath: instancePath + "/incarnation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/incarnation/pattern", keyword: "pattern", params: { pattern: "^[A-Za-z0-9_-]+$" } }], !1;
                            } else
                              return validate284.errors = [{ instancePath: instancePath + "/incarnation", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/incarnation/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid7 = _errs51 === errors;
                        } else
                          var valid7 = !0;
                        if (valid7) {
                          if (data.event !== void 0) {
                            let _errs53 = errors;
                            if (data.event !== "capture-checkpoint")
                              return validate284.errors = [{ instancePath: instancePath + "/event", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/event/const", keyword: "const", params: { allowedValue: "capture-checkpoint" } }], !1;
                            var valid7 = _errs53 === errors;
                          } else
                            var valid7 = !0;
                          if (valid7) {
                            if (data.sequence !== void 0) {
                              let data17 = data.sequence, _errs54 = errors;
                              if (!(typeof data17 == "number" && !(data17 % 1) && !isNaN(data17)))
                                return validate284.errors = [{ instancePath: instancePath + "/sequence", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/sequence/type", keyword: "type", params: { type: "integer" } }], !1;
                              if (errors === _errs54 && typeof data17 == "number") {
                                if (data17 > 9007199254740991 || isNaN(data17))
                                  return validate284.errors = [{ instancePath: instancePath + "/sequence", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/sequence/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                if (data17 < 1 || isNaN(data17))
                                  return validate284.errors = [{ instancePath: instancePath + "/sequence", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/sequence/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                              }
                              var valid7 = _errs54 === errors;
                            } else
                              var valid7 = !0;
                            if (valid7) {
                              if (data.highWater !== void 0) {
                                let data18 = data.highWater, _errs56 = errors;
                                if (!(typeof data18 == "number" && !(data18 % 1) && !isNaN(data18)))
                                  return validate284.errors = [{ instancePath: instancePath + "/highWater", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/highWater/type", keyword: "type", params: { type: "integer" } }], !1;
                                if (errors === _errs56 && typeof data18 == "number") {
                                  if (data18 > 9007199254740991 || isNaN(data18))
                                    return validate284.errors = [{ instancePath: instancePath + "/highWater", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/highWater/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                  if (data18 < 1 || isNaN(data18))
                                    return validate284.errors = [{ instancePath: instancePath + "/highWater", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/highWater/minimum", keyword: "minimum", params: { comparison: ">=", limit: 1 } }], !1;
                                }
                                var valid7 = _errs56 === errors;
                              } else
                                var valid7 = !0;
                              if (valid7) {
                                if (data.at !== void 0) {
                                  let data19 = data.at, _errs58 = errors;
                                  if (errors === _errs58)
                                    if (typeof data19 == "number") {
                                      if (data19 < 0 || isNaN(data19))
                                        return validate284.errors = [{ instancePath: instancePath + "/at", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/at/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                    } else
                                      return validate284.errors = [{ instancePath: instancePath + "/at", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/at/type", keyword: "type", params: { type: "number" } }], !1;
                                  var valid7 = _errs58 === errors;
                                } else
                                  var valid7 = !0;
                                if (valid7)
                                  if (data.epoch !== void 0) {
                                    let data20 = data.epoch, _errs60 = errors;
                                    if (errors === _errs60)
                                      if (typeof data20 == "string") {
                                        if (!pattern22.test(data20))
                                          return validate284.errors = [{ instancePath: instancePath + "/epoch", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/epoch/pattern", keyword: "pattern", params: { pattern: "^\\d{1,16}(?:\\.\\d{1,6})?$" } }], !1;
                                      } else
                                        return validate284.errors = [{ instancePath: instancePath + "/epoch", schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/properties/epoch/type", keyword: "type", params: { type: "string" } }], !1;
                                    var valid7 = _errs60 === errors;
                                  } else
                                    var valid7 = !0;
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
      return validate284.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-checkpoint/type", keyword: "type", params: { type: "object" } }], !1;
  return validate284.errors = vErrors, errors === 0;
}
var check89 = validate285;
function validate285(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate285.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/trace-demand/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate285.errors = vErrors, errors === 0);
}
var check90 = validate286;
var schema290 = { type: "object", additionalProperties: !1, required: ["sourceCapture"], properties: { sourceCapture: { $ref: "#/components/schemas/capture" }, numPeers: { type: "number" }, downloadSpeed: { type: "number" }, uploadSpeed: { type: "number" }, selectionLimit: { type: ["object", "null"], description: "The sums of SelectionLimit.js." }, connectedPeers: { type: "number" }, deliveringPeers: { type: "number" }, knownPeers: { type: ["number", "null"] }, queuedPeers: { type: ["number", "null"] }, trackerSeeders: { type: ["number", "null"], description: "As a tracker says it." }, trackerLeechers: { type: ["number", "null"] }, trackersAnswered: { type: "number" }, secondsToFirstPeer: { type: ["number", "null"] }, secondsWaitingForFirstPeer: { type: ["number", "null"] }, fileProgress: { type: ["number", "null"] }, fileDownloaded: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, fileLength: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, fileOffset: { $ref: "#/components/schemas/whole" }, pieceLength: { $ref: "#/components/schemas/whole" }, residence: { type: "array", items: { type: "object", additionalProperties: !1, required: ["start", "end", "location"], properties: { start: { $ref: "#/components/schemas/whole" }, end: { $ref: "#/components/schemas/whole", description: "Exclusive." }, location: { type: "string" } } } }, fileAvailable: { type: "boolean" }, resumeNeededBytes: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, resumeDownloadedBytes: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, resumeAnchorByteStart: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, headerBytes: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, headerDownloadedBytes: { type: ["integer", "null"], minimum: 0, maximum: 9007199254740991 }, pending: { const: !0, description: "The source is not ready, and there are no figures." }, downloadForecast: { type: "object", additionalProperties: !1, required: ["measuredAt", "plannedBytes", "global", "ranges", "capture"], properties: { measuredAt: { type: "number" }, plannedBytes: { type: "number" }, global: { const: !0 }, ranges: { type: "array", items: { type: "object", additionalProperties: !1, required: ["start", "end", "availableAt"], properties: { start: { $ref: "#/components/schemas/whole" }, end: { $ref: "#/components/schemas/whole", description: "Exclusive." }, availableAt: { type: ["number", "null"], description: "null when no date is known." } } } }, capture: { $ref: "#/components/schemas/capture" } } }, supply: { type: ["object", "null"], additionalProperties: !1, required: ["requiredSpeed", "worstWaitSec", "medianIntervalSec", "samples", "minimumBufferSec"], properties: { requiredSpeed: { type: "number" }, worstWaitSec: { type: "number" }, medianIntervalSec: { type: "number" }, samples: { $ref: "#/components/schemas/whole" }, minimumBufferSec: { type: ["number", "null"] } } }, forecastMs: { type: "number" } } }, schema291 = { type: "object", description: "When and by whom a figure was read, on the clock it names.", additionalProperties: !1, required: ["owner", "clock", "clockEpoch", "startedAt", "completedAt", "revision", "validity", "unknownReason"], properties: { owner: { type: "string" }, clock: { type: "string" }, clockEpoch: { type: "number" }, startedAt: { type: "number" }, completedAt: { type: "number" }, revision: { $ref: "#/components/schemas/whole" }, validity: { enum: ["valid", "unknown"] }, unknownReason: { type: ["string", "null"] } } };
function validate288(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.owner === void 0 && (missing0 = "owner") || data.clock === void 0 && (missing0 = "clock") || data.clockEpoch === void 0 && (missing0 = "clockEpoch") || data.startedAt === void 0 && (missing0 = "startedAt") || data.completedAt === void 0 && (missing0 = "completedAt") || data.revision === void 0 && (missing0 = "revision") || data.validity === void 0 && (missing0 = "validity") || data.unknownReason === void 0 && (missing0 = "unknownReason"))
        return validate288.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!(key0 === "owner" || key0 === "clock" || key0 === "clockEpoch" || key0 === "startedAt" || key0 === "completedAt" || key0 === "revision" || key0 === "validity" || key0 === "unknownReason")) {
            return validate288.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.owner !== void 0) {
            let _errs2 = errors;
            if (typeof data.owner != "string")
              return validate288.errors = [{ instancePath: instancePath + "/owner", schemaPath: "#/properties/owner/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.clock !== void 0) {
              let _errs4 = errors;
              if (typeof data.clock != "string")
                return validate288.errors = [{ instancePath: instancePath + "/clock", schemaPath: "#/properties/clock/type", keyword: "type", params: { type: "string" } }], !1;
              var valid0 = _errs4 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.clockEpoch !== void 0) {
                let _errs6 = errors;
                if (typeof data.clockEpoch != "number")
                  return validate288.errors = [{ instancePath: instancePath + "/clockEpoch", schemaPath: "#/properties/clockEpoch/type", keyword: "type", params: { type: "number" } }], !1;
                var valid0 = _errs6 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.startedAt !== void 0) {
                  let _errs8 = errors;
                  if (typeof data.startedAt != "number")
                    return validate288.errors = [{ instancePath: instancePath + "/startedAt", schemaPath: "#/properties/startedAt/type", keyword: "type", params: { type: "number" } }], !1;
                  var valid0 = _errs8 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.completedAt !== void 0) {
                    let _errs10 = errors;
                    if (typeof data.completedAt != "number")
                      return validate288.errors = [{ instancePath: instancePath + "/completedAt", schemaPath: "#/properties/completedAt/type", keyword: "type", params: { type: "number" } }], !1;
                    var valid0 = _errs10 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.revision !== void 0) {
                      let data5 = data.revision, _errs12 = errors, _errs13 = errors;
                      if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5)))
                        return validate288.errors = [{ instancePath: instancePath + "/revision", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                      if (errors === _errs13 && typeof data5 == "number") {
                        if (data5 > 9007199254740991 || isNaN(data5))
                          return validate288.errors = [{ instancePath: instancePath + "/revision", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                        if (data5 < 0 || isNaN(data5))
                          return validate288.errors = [{ instancePath: instancePath + "/revision", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                      }
                      var valid0 = _errs12 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.validity !== void 0) {
                        let data6 = data.validity, _errs15 = errors;
                        if (!(data6 === "valid" || data6 === "unknown"))
                          return validate288.errors = [{ instancePath: instancePath + "/validity", schemaPath: "#/properties/validity/enum", keyword: "enum", params: { allowedValues: schema291.properties.validity.enum } }], !1;
                        var valid0 = _errs15 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0)
                        if (data.unknownReason !== void 0) {
                          let data7 = data.unknownReason, _errs16 = errors;
                          if (typeof data7 != "string" && data7 !== null)
                            return validate288.errors = [{ instancePath: instancePath + "/unknownReason", schemaPath: "#/properties/unknownReason/type", keyword: "type", params: { type: schema291.properties.unknownReason.type } }], !1;
                          var valid0 = _errs16 === errors;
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
      return validate288.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate288.errors = vErrors, errors === 0;
}
function validate287(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.sourceCapture === void 0 && (missing0 = "sourceCapture"))
        return validate287.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!func8.call(schema290.properties, key0)) {
            return validate287.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.sourceCapture !== void 0) {
            let _errs2 = errors;
            validate288(data.sourceCapture, { instancePath: instancePath + "/sourceCapture", parentData: data, parentDataProperty: "sourceCapture", rootData }) || (vErrors = vErrors === null ? validate288.errors : vErrors.concat(validate288.errors), errors = vErrors.length);
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.numPeers !== void 0) {
              let _errs3 = errors;
              if (typeof data.numPeers != "number")
                return validate287.errors = [{ instancePath: instancePath + "/numPeers", schemaPath: "#/properties/numPeers/type", keyword: "type", params: { type: "number" } }], !1;
              var valid0 = _errs3 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.downloadSpeed !== void 0) {
                let _errs5 = errors;
                if (typeof data.downloadSpeed != "number")
                  return validate287.errors = [{ instancePath: instancePath + "/downloadSpeed", schemaPath: "#/properties/downloadSpeed/type", keyword: "type", params: { type: "number" } }], !1;
                var valid0 = _errs5 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.uploadSpeed !== void 0) {
                  let _errs7 = errors;
                  if (typeof data.uploadSpeed != "number")
                    return validate287.errors = [{ instancePath: instancePath + "/uploadSpeed", schemaPath: "#/properties/uploadSpeed/type", keyword: "type", params: { type: "number" } }], !1;
                  var valid0 = _errs7 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.selectionLimit !== void 0) {
                    let data4 = data.selectionLimit, _errs9 = errors;
                    if (!(data4 && typeof data4 == "object" && !Array.isArray(data4)) && data4 !== null)
                      return validate287.errors = [{ instancePath: instancePath + "/selectionLimit", schemaPath: "#/properties/selectionLimit/type", keyword: "type", params: { type: schema290.properties.selectionLimit.type } }], !1;
                    var valid0 = _errs9 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.connectedPeers !== void 0) {
                      let _errs11 = errors;
                      if (typeof data.connectedPeers != "number")
                        return validate287.errors = [{ instancePath: instancePath + "/connectedPeers", schemaPath: "#/properties/connectedPeers/type", keyword: "type", params: { type: "number" } }], !1;
                      var valid0 = _errs11 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.deliveringPeers !== void 0) {
                        let _errs13 = errors;
                        if (typeof data.deliveringPeers != "number")
                          return validate287.errors = [{ instancePath: instancePath + "/deliveringPeers", schemaPath: "#/properties/deliveringPeers/type", keyword: "type", params: { type: "number" } }], !1;
                        var valid0 = _errs13 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0) {
                        if (data.knownPeers !== void 0) {
                          let data7 = data.knownPeers, _errs15 = errors;
                          if (typeof data7 != "number" && data7 !== null)
                            return validate287.errors = [{ instancePath: instancePath + "/knownPeers", schemaPath: "#/properties/knownPeers/type", keyword: "type", params: { type: schema290.properties.knownPeers.type } }], !1;
                          var valid0 = _errs15 === errors;
                        } else
                          var valid0 = !0;
                        if (valid0) {
                          if (data.queuedPeers !== void 0) {
                            let data8 = data.queuedPeers, _errs17 = errors;
                            if (typeof data8 != "number" && data8 !== null)
                              return validate287.errors = [{ instancePath: instancePath + "/queuedPeers", schemaPath: "#/properties/queuedPeers/type", keyword: "type", params: { type: schema290.properties.queuedPeers.type } }], !1;
                            var valid0 = _errs17 === errors;
                          } else
                            var valid0 = !0;
                          if (valid0) {
                            if (data.trackerSeeders !== void 0) {
                              let data9 = data.trackerSeeders, _errs19 = errors;
                              if (typeof data9 != "number" && data9 !== null)
                                return validate287.errors = [{ instancePath: instancePath + "/trackerSeeders", schemaPath: "#/properties/trackerSeeders/type", keyword: "type", params: { type: schema290.properties.trackerSeeders.type } }], !1;
                              var valid0 = _errs19 === errors;
                            } else
                              var valid0 = !0;
                            if (valid0) {
                              if (data.trackerLeechers !== void 0) {
                                let data10 = data.trackerLeechers, _errs21 = errors;
                                if (typeof data10 != "number" && data10 !== null)
                                  return validate287.errors = [{ instancePath: instancePath + "/trackerLeechers", schemaPath: "#/properties/trackerLeechers/type", keyword: "type", params: { type: schema290.properties.trackerLeechers.type } }], !1;
                                var valid0 = _errs21 === errors;
                              } else
                                var valid0 = !0;
                              if (valid0) {
                                if (data.trackersAnswered !== void 0) {
                                  let _errs23 = errors;
                                  if (typeof data.trackersAnswered != "number")
                                    return validate287.errors = [{ instancePath: instancePath + "/trackersAnswered", schemaPath: "#/properties/trackersAnswered/type", keyword: "type", params: { type: "number" } }], !1;
                                  var valid0 = _errs23 === errors;
                                } else
                                  var valid0 = !0;
                                if (valid0) {
                                  if (data.secondsToFirstPeer !== void 0) {
                                    let data12 = data.secondsToFirstPeer, _errs25 = errors;
                                    if (typeof data12 != "number" && data12 !== null)
                                      return validate287.errors = [{ instancePath: instancePath + "/secondsToFirstPeer", schemaPath: "#/properties/secondsToFirstPeer/type", keyword: "type", params: { type: schema290.properties.secondsToFirstPeer.type } }], !1;
                                    var valid0 = _errs25 === errors;
                                  } else
                                    var valid0 = !0;
                                  if (valid0) {
                                    if (data.secondsWaitingForFirstPeer !== void 0) {
                                      let data13 = data.secondsWaitingForFirstPeer, _errs27 = errors;
                                      if (typeof data13 != "number" && data13 !== null)
                                        return validate287.errors = [{ instancePath: instancePath + "/secondsWaitingForFirstPeer", schemaPath: "#/properties/secondsWaitingForFirstPeer/type", keyword: "type", params: { type: schema290.properties.secondsWaitingForFirstPeer.type } }], !1;
                                      var valid0 = _errs27 === errors;
                                    } else
                                      var valid0 = !0;
                                    if (valid0) {
                                      if (data.fileProgress !== void 0) {
                                        let data14 = data.fileProgress, _errs29 = errors;
                                        if (typeof data14 != "number" && data14 !== null)
                                          return validate287.errors = [{ instancePath: instancePath + "/fileProgress", schemaPath: "#/properties/fileProgress/type", keyword: "type", params: { type: schema290.properties.fileProgress.type } }], !1;
                                        var valid0 = _errs29 === errors;
                                      } else
                                        var valid0 = !0;
                                      if (valid0) {
                                        if (data.fileDownloaded !== void 0) {
                                          let data15 = data.fileDownloaded, _errs31 = errors;
                                          if (!(typeof data15 == "number" && !(data15 % 1) && !isNaN(data15)) && data15 !== null)
                                            return validate287.errors = [{ instancePath: instancePath + "/fileDownloaded", schemaPath: "#/properties/fileDownloaded/type", keyword: "type", params: { type: schema290.properties.fileDownloaded.type } }], !1;
                                          if (errors === _errs31 && typeof data15 == "number") {
                                            if (data15 > 9007199254740991 || isNaN(data15))
                                              return validate287.errors = [{ instancePath: instancePath + "/fileDownloaded", schemaPath: "#/properties/fileDownloaded/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                            if (data15 < 0 || isNaN(data15))
                                              return validate287.errors = [{ instancePath: instancePath + "/fileDownloaded", schemaPath: "#/properties/fileDownloaded/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                          }
                                          var valid0 = _errs31 === errors;
                                        } else
                                          var valid0 = !0;
                                        if (valid0) {
                                          if (data.fileLength !== void 0) {
                                            let data16 = data.fileLength, _errs33 = errors;
                                            if (!(typeof data16 == "number" && !(data16 % 1) && !isNaN(data16)) && data16 !== null)
                                              return validate287.errors = [{ instancePath: instancePath + "/fileLength", schemaPath: "#/properties/fileLength/type", keyword: "type", params: { type: schema290.properties.fileLength.type } }], !1;
                                            if (errors === _errs33 && typeof data16 == "number") {
                                              if (data16 > 9007199254740991 || isNaN(data16))
                                                return validate287.errors = [{ instancePath: instancePath + "/fileLength", schemaPath: "#/properties/fileLength/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                              if (data16 < 0 || isNaN(data16))
                                                return validate287.errors = [{ instancePath: instancePath + "/fileLength", schemaPath: "#/properties/fileLength/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                            }
                                            var valid0 = _errs33 === errors;
                                          } else
                                            var valid0 = !0;
                                          if (valid0) {
                                            if (data.fileOffset !== void 0) {
                                              let data17 = data.fileOffset, _errs35 = errors, _errs36 = errors;
                                              if (!(typeof data17 == "number" && !(data17 % 1) && !isNaN(data17)))
                                                return validate287.errors = [{ instancePath: instancePath + "/fileOffset", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                              if (errors === _errs36 && typeof data17 == "number") {
                                                if (data17 > 9007199254740991 || isNaN(data17))
                                                  return validate287.errors = [{ instancePath: instancePath + "/fileOffset", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                if (data17 < 0 || isNaN(data17))
                                                  return validate287.errors = [{ instancePath: instancePath + "/fileOffset", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                              }
                                              var valid0 = _errs35 === errors;
                                            } else
                                              var valid0 = !0;
                                            if (valid0) {
                                              if (data.pieceLength !== void 0) {
                                                let data18 = data.pieceLength, _errs38 = errors, _errs39 = errors;
                                                if (!(typeof data18 == "number" && !(data18 % 1) && !isNaN(data18)))
                                                  return validate287.errors = [{ instancePath: instancePath + "/pieceLength", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                                if (errors === _errs39 && typeof data18 == "number") {
                                                  if (data18 > 9007199254740991 || isNaN(data18))
                                                    return validate287.errors = [{ instancePath: instancePath + "/pieceLength", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                  if (data18 < 0 || isNaN(data18))
                                                    return validate287.errors = [{ instancePath: instancePath + "/pieceLength", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                }
                                                var valid0 = _errs38 === errors;
                                              } else
                                                var valid0 = !0;
                                              if (valid0) {
                                                if (data.residence !== void 0) {
                                                  let data19 = data.residence, _errs41 = errors;
                                                  if (errors === _errs41)
                                                    if (Array.isArray(data19)) {
                                                      var valid3 = !0;
                                                      let len0 = data19.length;
                                                      for (let i0 = 0; i0 < len0; i0++) {
                                                        let data20 = data19[i0], _errs43 = errors;
                                                        if (errors === _errs43)
                                                          if (data20 && typeof data20 == "object" && !Array.isArray(data20)) {
                                                            let missing1;
                                                            if (data20.start === void 0 && (missing1 = "start") || data20.end === void 0 && (missing1 = "end") || data20.location === void 0 && (missing1 = "location"))
                                                              return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0, schemaPath: "#/properties/residence/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                                                            {
                                                              let _errs45 = errors;
                                                              for (let key1 in data20)
                                                                if (!(key1 === "start" || key1 === "end" || key1 === "location")) {
                                                                  return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0, schemaPath: "#/properties/residence/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                                                  break;
                                                                }
                                                              if (_errs45 === errors) {
                                                                if (data20.start !== void 0) {
                                                                  let data21 = data20.start, _errs46 = errors, _errs47 = errors;
                                                                  if (!(typeof data21 == "number" && !(data21 % 1) && !isNaN(data21)))
                                                                    return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0 + "/start", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                                                  if (errors === _errs47 && typeof data21 == "number") {
                                                                    if (data21 > 9007199254740991 || isNaN(data21))
                                                                      return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0 + "/start", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                                    if (data21 < 0 || isNaN(data21))
                                                                      return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0 + "/start", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                  }
                                                                  var valid4 = _errs46 === errors;
                                                                } else
                                                                  var valid4 = !0;
                                                                if (valid4) {
                                                                  if (data20.end !== void 0) {
                                                                    let data22 = data20.end, _errs49 = errors, _errs50 = errors;
                                                                    if (!(typeof data22 == "number" && !(data22 % 1) && !isNaN(data22)))
                                                                      return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0 + "/end", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                                                    if (errors === _errs50 && typeof data22 == "number") {
                                                                      if (data22 > 9007199254740991 || isNaN(data22))
                                                                        return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0 + "/end", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                                      if (data22 < 0 || isNaN(data22))
                                                                        return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0 + "/end", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                    }
                                                                    var valid4 = _errs49 === errors;
                                                                  } else
                                                                    var valid4 = !0;
                                                                  if (valid4)
                                                                    if (data20.location !== void 0) {
                                                                      let _errs52 = errors;
                                                                      if (typeof data20.location != "string")
                                                                        return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0 + "/location", schemaPath: "#/properties/residence/items/properties/location/type", keyword: "type", params: { type: "string" } }], !1;
                                                                      var valid4 = _errs52 === errors;
                                                                    } else
                                                                      var valid4 = !0;
                                                                }
                                                              }
                                                            }
                                                          } else
                                                            return validate287.errors = [{ instancePath: instancePath + "/residence/" + i0, schemaPath: "#/properties/residence/items/type", keyword: "type", params: { type: "object" } }], !1;
                                                        var valid3 = _errs43 === errors;
                                                        if (!valid3)
                                                          break;
                                                      }
                                                    } else
                                                      return validate287.errors = [{ instancePath: instancePath + "/residence", schemaPath: "#/properties/residence/type", keyword: "type", params: { type: "array" } }], !1;
                                                  var valid0 = _errs41 === errors;
                                                } else
                                                  var valid0 = !0;
                                                if (valid0) {
                                                  if (data.fileAvailable !== void 0) {
                                                    let _errs54 = errors;
                                                    if (typeof data.fileAvailable != "boolean")
                                                      return validate287.errors = [{ instancePath: instancePath + "/fileAvailable", schemaPath: "#/properties/fileAvailable/type", keyword: "type", params: { type: "boolean" } }], !1;
                                                    var valid0 = _errs54 === errors;
                                                  } else
                                                    var valid0 = !0;
                                                  if (valid0) {
                                                    if (data.resumeNeededBytes !== void 0) {
                                                      let data25 = data.resumeNeededBytes, _errs56 = errors;
                                                      if (!(typeof data25 == "number" && !(data25 % 1) && !isNaN(data25)) && data25 !== null)
                                                        return validate287.errors = [{ instancePath: instancePath + "/resumeNeededBytes", schemaPath: "#/properties/resumeNeededBytes/type", keyword: "type", params: { type: schema290.properties.resumeNeededBytes.type } }], !1;
                                                      if (errors === _errs56 && typeof data25 == "number") {
                                                        if (data25 > 9007199254740991 || isNaN(data25))
                                                          return validate287.errors = [{ instancePath: instancePath + "/resumeNeededBytes", schemaPath: "#/properties/resumeNeededBytes/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                        if (data25 < 0 || isNaN(data25))
                                                          return validate287.errors = [{ instancePath: instancePath + "/resumeNeededBytes", schemaPath: "#/properties/resumeNeededBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                      }
                                                      var valid0 = _errs56 === errors;
                                                    } else
                                                      var valid0 = !0;
                                                    if (valid0) {
                                                      if (data.resumeDownloadedBytes !== void 0) {
                                                        let data26 = data.resumeDownloadedBytes, _errs58 = errors;
                                                        if (!(typeof data26 == "number" && !(data26 % 1) && !isNaN(data26)) && data26 !== null)
                                                          return validate287.errors = [{ instancePath: instancePath + "/resumeDownloadedBytes", schemaPath: "#/properties/resumeDownloadedBytes/type", keyword: "type", params: { type: schema290.properties.resumeDownloadedBytes.type } }], !1;
                                                        if (errors === _errs58 && typeof data26 == "number") {
                                                          if (data26 > 9007199254740991 || isNaN(data26))
                                                            return validate287.errors = [{ instancePath: instancePath + "/resumeDownloadedBytes", schemaPath: "#/properties/resumeDownloadedBytes/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                          if (data26 < 0 || isNaN(data26))
                                                            return validate287.errors = [{ instancePath: instancePath + "/resumeDownloadedBytes", schemaPath: "#/properties/resumeDownloadedBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                        }
                                                        var valid0 = _errs58 === errors;
                                                      } else
                                                        var valid0 = !0;
                                                      if (valid0) {
                                                        if (data.resumeAnchorByteStart !== void 0) {
                                                          let data27 = data.resumeAnchorByteStart, _errs60 = errors;
                                                          if (!(typeof data27 == "number" && !(data27 % 1) && !isNaN(data27)) && data27 !== null)
                                                            return validate287.errors = [{ instancePath: instancePath + "/resumeAnchorByteStart", schemaPath: "#/properties/resumeAnchorByteStart/type", keyword: "type", params: { type: schema290.properties.resumeAnchorByteStart.type } }], !1;
                                                          if (errors === _errs60 && typeof data27 == "number") {
                                                            if (data27 > 9007199254740991 || isNaN(data27))
                                                              return validate287.errors = [{ instancePath: instancePath + "/resumeAnchorByteStart", schemaPath: "#/properties/resumeAnchorByteStart/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                            if (data27 < 0 || isNaN(data27))
                                                              return validate287.errors = [{ instancePath: instancePath + "/resumeAnchorByteStart", schemaPath: "#/properties/resumeAnchorByteStart/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                          }
                                                          var valid0 = _errs60 === errors;
                                                        } else
                                                          var valid0 = !0;
                                                        if (valid0) {
                                                          if (data.headerBytes !== void 0) {
                                                            let data28 = data.headerBytes, _errs62 = errors;
                                                            if (!(typeof data28 == "number" && !(data28 % 1) && !isNaN(data28)) && data28 !== null)
                                                              return validate287.errors = [{ instancePath: instancePath + "/headerBytes", schemaPath: "#/properties/headerBytes/type", keyword: "type", params: { type: schema290.properties.headerBytes.type } }], !1;
                                                            if (errors === _errs62 && typeof data28 == "number") {
                                                              if (data28 > 9007199254740991 || isNaN(data28))
                                                                return validate287.errors = [{ instancePath: instancePath + "/headerBytes", schemaPath: "#/properties/headerBytes/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                              if (data28 < 0 || isNaN(data28))
                                                                return validate287.errors = [{ instancePath: instancePath + "/headerBytes", schemaPath: "#/properties/headerBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                            }
                                                            var valid0 = _errs62 === errors;
                                                          } else
                                                            var valid0 = !0;
                                                          if (valid0) {
                                                            if (data.headerDownloadedBytes !== void 0) {
                                                              let data29 = data.headerDownloadedBytes, _errs64 = errors;
                                                              if (!(typeof data29 == "number" && !(data29 % 1) && !isNaN(data29)) && data29 !== null)
                                                                return validate287.errors = [{ instancePath: instancePath + "/headerDownloadedBytes", schemaPath: "#/properties/headerDownloadedBytes/type", keyword: "type", params: { type: schema290.properties.headerDownloadedBytes.type } }], !1;
                                                              if (errors === _errs64 && typeof data29 == "number") {
                                                                if (data29 > 9007199254740991 || isNaN(data29))
                                                                  return validate287.errors = [{ instancePath: instancePath + "/headerDownloadedBytes", schemaPath: "#/properties/headerDownloadedBytes/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                                if (data29 < 0 || isNaN(data29))
                                                                  return validate287.errors = [{ instancePath: instancePath + "/headerDownloadedBytes", schemaPath: "#/properties/headerDownloadedBytes/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                              }
                                                              var valid0 = _errs64 === errors;
                                                            } else
                                                              var valid0 = !0;
                                                            if (valid0) {
                                                              if (data.pending !== void 0) {
                                                                let _errs66 = errors;
                                                                if (data.pending !== !0)
                                                                  return validate287.errors = [{ instancePath: instancePath + "/pending", schemaPath: "#/properties/pending/const", keyword: "const", params: { allowedValue: !0 } }], !1;
                                                                var valid0 = _errs66 === errors;
                                                              } else
                                                                var valid0 = !0;
                                                              if (valid0) {
                                                                if (data.downloadForecast !== void 0) {
                                                                  let data31 = data.downloadForecast, _errs67 = errors;
                                                                  if (errors === _errs67)
                                                                    if (data31 && typeof data31 == "object" && !Array.isArray(data31)) {
                                                                      let missing2;
                                                                      if (data31.measuredAt === void 0 && (missing2 = "measuredAt") || data31.plannedBytes === void 0 && (missing2 = "plannedBytes") || data31.global === void 0 && (missing2 = "global") || data31.ranges === void 0 && (missing2 = "ranges") || data31.capture === void 0 && (missing2 = "capture"))
                                                                        return validate287.errors = [{ instancePath: instancePath + "/downloadForecast", schemaPath: "#/properties/downloadForecast/required", keyword: "required", params: { missingProperty: missing2 } }], !1;
                                                                      {
                                                                        let _errs69 = errors;
                                                                        for (let key2 in data31)
                                                                          if (!(key2 === "measuredAt" || key2 === "plannedBytes" || key2 === "global" || key2 === "ranges" || key2 === "capture")) {
                                                                            return validate287.errors = [{ instancePath: instancePath + "/downloadForecast", schemaPath: "#/properties/downloadForecast/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key2 } }], !1;
                                                                            break;
                                                                          }
                                                                        if (_errs69 === errors) {
                                                                          if (data31.measuredAt !== void 0) {
                                                                            let _errs70 = errors;
                                                                            if (typeof data31.measuredAt != "number")
                                                                              return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/measuredAt", schemaPath: "#/properties/downloadForecast/properties/measuredAt/type", keyword: "type", params: { type: "number" } }], !1;
                                                                            var valid7 = _errs70 === errors;
                                                                          } else
                                                                            var valid7 = !0;
                                                                          if (valid7) {
                                                                            if (data31.plannedBytes !== void 0) {
                                                                              let _errs72 = errors;
                                                                              if (typeof data31.plannedBytes != "number")
                                                                                return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/plannedBytes", schemaPath: "#/properties/downloadForecast/properties/plannedBytes/type", keyword: "type", params: { type: "number" } }], !1;
                                                                              var valid7 = _errs72 === errors;
                                                                            } else
                                                                              var valid7 = !0;
                                                                            if (valid7) {
                                                                              if (data31.global !== void 0) {
                                                                                let _errs74 = errors;
                                                                                if (data31.global !== !0)
                                                                                  return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/global", schemaPath: "#/properties/downloadForecast/properties/global/const", keyword: "const", params: { allowedValue: !0 } }], !1;
                                                                                var valid7 = _errs74 === errors;
                                                                              } else
                                                                                var valid7 = !0;
                                                                              if (valid7) {
                                                                                if (data31.ranges !== void 0) {
                                                                                  let data35 = data31.ranges, _errs75 = errors;
                                                                                  if (errors === _errs75)
                                                                                    if (Array.isArray(data35)) {
                                                                                      var valid8 = !0;
                                                                                      let len1 = data35.length;
                                                                                      for (let i1 = 0; i1 < len1; i1++) {
                                                                                        let data36 = data35[i1], _errs77 = errors;
                                                                                        if (errors === _errs77)
                                                                                          if (data36 && typeof data36 == "object" && !Array.isArray(data36)) {
                                                                                            let missing3;
                                                                                            if (data36.start === void 0 && (missing3 = "start") || data36.end === void 0 && (missing3 = "end") || data36.availableAt === void 0 && (missing3 = "availableAt"))
                                                                                              return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1, schemaPath: "#/properties/downloadForecast/properties/ranges/items/required", keyword: "required", params: { missingProperty: missing3 } }], !1;
                                                                                            {
                                                                                              let _errs79 = errors;
                                                                                              for (let key3 in data36)
                                                                                                if (!(key3 === "start" || key3 === "end" || key3 === "availableAt")) {
                                                                                                  return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1, schemaPath: "#/properties/downloadForecast/properties/ranges/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key3 } }], !1;
                                                                                                  break;
                                                                                                }
                                                                                              if (_errs79 === errors) {
                                                                                                if (data36.start !== void 0) {
                                                                                                  let data37 = data36.start, _errs80 = errors, _errs81 = errors;
                                                                                                  if (!(typeof data37 == "number" && !(data37 % 1) && !isNaN(data37)))
                                                                                                    return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1 + "/start", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                                                                                  if (errors === _errs81 && typeof data37 == "number") {
                                                                                                    if (data37 > 9007199254740991 || isNaN(data37))
                                                                                                      return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1 + "/start", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                                                                    if (data37 < 0 || isNaN(data37))
                                                                                                      return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1 + "/start", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                                                  }
                                                                                                  var valid9 = _errs80 === errors;
                                                                                                } else
                                                                                                  var valid9 = !0;
                                                                                                if (valid9) {
                                                                                                  if (data36.end !== void 0) {
                                                                                                    let data38 = data36.end, _errs83 = errors, _errs84 = errors;
                                                                                                    if (!(typeof data38 == "number" && !(data38 % 1) && !isNaN(data38)))
                                                                                                      return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1 + "/end", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                                                                                    if (errors === _errs84 && typeof data38 == "number") {
                                                                                                      if (data38 > 9007199254740991 || isNaN(data38))
                                                                                                        return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1 + "/end", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                                                                      if (data38 < 0 || isNaN(data38))
                                                                                                        return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1 + "/end", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                                                    }
                                                                                                    var valid9 = _errs83 === errors;
                                                                                                  } else
                                                                                                    var valid9 = !0;
                                                                                                  if (valid9)
                                                                                                    if (data36.availableAt !== void 0) {
                                                                                                      let data39 = data36.availableAt, _errs86 = errors;
                                                                                                      if (typeof data39 != "number" && data39 !== null)
                                                                                                        return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1 + "/availableAt", schemaPath: "#/properties/downloadForecast/properties/ranges/items/properties/availableAt/type", keyword: "type", params: { type: schema290.properties.downloadForecast.properties.ranges.items.properties.availableAt.type } }], !1;
                                                                                                      var valid9 = _errs86 === errors;
                                                                                                    } else
                                                                                                      var valid9 = !0;
                                                                                                }
                                                                                              }
                                                                                            }
                                                                                          } else
                                                                                            return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges/" + i1, schemaPath: "#/properties/downloadForecast/properties/ranges/items/type", keyword: "type", params: { type: "object" } }], !1;
                                                                                        var valid8 = _errs77 === errors;
                                                                                        if (!valid8)
                                                                                          break;
                                                                                      }
                                                                                    } else
                                                                                      return validate287.errors = [{ instancePath: instancePath + "/downloadForecast/ranges", schemaPath: "#/properties/downloadForecast/properties/ranges/type", keyword: "type", params: { type: "array" } }], !1;
                                                                                  var valid7 = _errs75 === errors;
                                                                                } else
                                                                                  var valid7 = !0;
                                                                                if (valid7)
                                                                                  if (data31.capture !== void 0) {
                                                                                    let _errs88 = errors;
                                                                                    validate288(data31.capture, { instancePath: instancePath + "/downloadForecast/capture", parentData: data31, parentDataProperty: "capture", rootData }) || (vErrors = vErrors === null ? validate288.errors : vErrors.concat(validate288.errors), errors = vErrors.length);
                                                                                    var valid7 = _errs88 === errors;
                                                                                  } else
                                                                                    var valid7 = !0;
                                                                              }
                                                                            }
                                                                          }
                                                                        }
                                                                      }
                                                                    } else
                                                                      return validate287.errors = [{ instancePath: instancePath + "/downloadForecast", schemaPath: "#/properties/downloadForecast/type", keyword: "type", params: { type: "object" } }], !1;
                                                                  var valid0 = _errs67 === errors;
                                                                } else
                                                                  var valid0 = !0;
                                                                if (valid0) {
                                                                  if (data.supply !== void 0) {
                                                                    let data41 = data.supply, _errs89 = errors;
                                                                    if (!(data41 && typeof data41 == "object" && !Array.isArray(data41)) && data41 !== null)
                                                                      return validate287.errors = [{ instancePath: instancePath + "/supply", schemaPath: "#/properties/supply/type", keyword: "type", params: { type: schema290.properties.supply.type } }], !1;
                                                                    if (errors === _errs89 && data41 && typeof data41 == "object" && !Array.isArray(data41)) {
                                                                      let missing4;
                                                                      if (data41.requiredSpeed === void 0 && (missing4 = "requiredSpeed") || data41.worstWaitSec === void 0 && (missing4 = "worstWaitSec") || data41.medianIntervalSec === void 0 && (missing4 = "medianIntervalSec") || data41.samples === void 0 && (missing4 = "samples") || data41.minimumBufferSec === void 0 && (missing4 = "minimumBufferSec"))
                                                                        return validate287.errors = [{ instancePath: instancePath + "/supply", schemaPath: "#/properties/supply/required", keyword: "required", params: { missingProperty: missing4 } }], !1;
                                                                      {
                                                                        let _errs91 = errors;
                                                                        for (let key4 in data41)
                                                                          if (!(key4 === "requiredSpeed" || key4 === "worstWaitSec" || key4 === "medianIntervalSec" || key4 === "samples" || key4 === "minimumBufferSec")) {
                                                                            return validate287.errors = [{ instancePath: instancePath + "/supply", schemaPath: "#/properties/supply/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key4 } }], !1;
                                                                            break;
                                                                          }
                                                                        if (_errs91 === errors) {
                                                                          if (data41.requiredSpeed !== void 0) {
                                                                            let _errs92 = errors;
                                                                            if (typeof data41.requiredSpeed != "number")
                                                                              return validate287.errors = [{ instancePath: instancePath + "/supply/requiredSpeed", schemaPath: "#/properties/supply/properties/requiredSpeed/type", keyword: "type", params: { type: "number" } }], !1;
                                                                            var valid12 = _errs92 === errors;
                                                                          } else
                                                                            var valid12 = !0;
                                                                          if (valid12) {
                                                                            if (data41.worstWaitSec !== void 0) {
                                                                              let _errs94 = errors;
                                                                              if (typeof data41.worstWaitSec != "number")
                                                                                return validate287.errors = [{ instancePath: instancePath + "/supply/worstWaitSec", schemaPath: "#/properties/supply/properties/worstWaitSec/type", keyword: "type", params: { type: "number" } }], !1;
                                                                              var valid12 = _errs94 === errors;
                                                                            } else
                                                                              var valid12 = !0;
                                                                            if (valid12) {
                                                                              if (data41.medianIntervalSec !== void 0) {
                                                                                let _errs96 = errors;
                                                                                if (typeof data41.medianIntervalSec != "number")
                                                                                  return validate287.errors = [{ instancePath: instancePath + "/supply/medianIntervalSec", schemaPath: "#/properties/supply/properties/medianIntervalSec/type", keyword: "type", params: { type: "number" } }], !1;
                                                                                var valid12 = _errs96 === errors;
                                                                              } else
                                                                                var valid12 = !0;
                                                                              if (valid12) {
                                                                                if (data41.samples !== void 0) {
                                                                                  let data45 = data41.samples, _errs98 = errors, _errs99 = errors;
                                                                                  if (!(typeof data45 == "number" && !(data45 % 1) && !isNaN(data45)))
                                                                                    return validate287.errors = [{ instancePath: instancePath + "/supply/samples", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                                                                  if (errors === _errs99 && typeof data45 == "number") {
                                                                                    if (data45 > 9007199254740991 || isNaN(data45))
                                                                                      return validate287.errors = [{ instancePath: instancePath + "/supply/samples", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                                                                    if (data45 < 0 || isNaN(data45))
                                                                                      return validate287.errors = [{ instancePath: instancePath + "/supply/samples", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                                                                  }
                                                                                  var valid12 = _errs98 === errors;
                                                                                } else
                                                                                  var valid12 = !0;
                                                                                if (valid12)
                                                                                  if (data41.minimumBufferSec !== void 0) {
                                                                                    let data46 = data41.minimumBufferSec, _errs101 = errors;
                                                                                    if (typeof data46 != "number" && data46 !== null)
                                                                                      return validate287.errors = [{ instancePath: instancePath + "/supply/minimumBufferSec", schemaPath: "#/properties/supply/properties/minimumBufferSec/type", keyword: "type", params: { type: schema290.properties.supply.properties.minimumBufferSec.type } }], !1;
                                                                                    var valid12 = _errs101 === errors;
                                                                                  } else
                                                                                    var valid12 = !0;
                                                                              }
                                                                            }
                                                                          }
                                                                        }
                                                                      }
                                                                    }
                                                                    var valid0 = _errs89 === errors;
                                                                  } else
                                                                    var valid0 = !0;
                                                                  if (valid0)
                                                                    if (data.forecastMs !== void 0) {
                                                                      let _errs103 = errors;
                                                                      if (typeof data.forecastMs != "number")
                                                                        return validate287.errors = [{ instancePath: instancePath + "/forecastMs", schemaPath: "#/properties/forecastMs/type", keyword: "type", params: { type: "number" } }], !1;
                                                                      var valid0 = _errs103 === errors;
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
      return validate287.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate287.errors = vErrors, errors === 0;
}
function validate286(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate287(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate287.errors : vErrors.concat(validate287.errors), errors = vErrors.length), validate286.errors = vErrors, errors === 0;
}
var check91 = validate292;
var schema301 = { type: "object", additionalProperties: !1, required: ["downloaded", "uploaded", "served", "threadCpuSeconds", "readerMs", "readerReads", "loopP99Ms", "loopMaxMs", "selection"], properties: { downloaded: { $ref: "#/components/schemas/whole" }, uploaded: { $ref: "#/components/schemas/whole" }, served: { $ref: "#/components/schemas/whole" }, threadCpuSeconds: { type: "number" }, readerMs: { type: "number" }, readerReads: { $ref: "#/components/schemas/whole" }, loopP99Ms: { type: ["number", "null"] }, loopMaxMs: { type: ["number", "null"] }, selection: { type: "object", additionalProperties: !1, required: ["ms", "heldBackMs", "freeBytes", "freeMs"], properties: { ms: { type: "number" }, heldBackMs: { type: "number" }, freeBytes: { type: "number" }, freeMs: { type: "number" } } } } };
function validate293(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.downloaded === void 0 && (missing0 = "downloaded") || data.uploaded === void 0 && (missing0 = "uploaded") || data.served === void 0 && (missing0 = "served") || data.threadCpuSeconds === void 0 && (missing0 = "threadCpuSeconds") || data.readerMs === void 0 && (missing0 = "readerMs") || data.readerReads === void 0 && (missing0 = "readerReads") || data.loopP99Ms === void 0 && (missing0 = "loopP99Ms") || data.loopMaxMs === void 0 && (missing0 = "loopMaxMs") || data.selection === void 0 && (missing0 = "selection"))
        return validate293.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (!func8.call(schema301.properties, key0)) {
            return validate293.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors) {
          if (data.downloaded !== void 0) {
            let data0 = data.downloaded, _errs2 = errors, _errs3 = errors;
            if (!(typeof data0 == "number" && !(data0 % 1) && !isNaN(data0)))
              return validate293.errors = [{ instancePath: instancePath + "/downloaded", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
            if (errors === _errs3 && typeof data0 == "number") {
              if (data0 > 9007199254740991 || isNaN(data0))
                return validate293.errors = [{ instancePath: instancePath + "/downloaded", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
              if (data0 < 0 || isNaN(data0))
                return validate293.errors = [{ instancePath: instancePath + "/downloaded", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
            }
            var valid0 = _errs2 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.uploaded !== void 0) {
              let data1 = data.uploaded, _errs5 = errors, _errs6 = errors;
              if (!(typeof data1 == "number" && !(data1 % 1) && !isNaN(data1)))
                return validate293.errors = [{ instancePath: instancePath + "/uploaded", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs6 && typeof data1 == "number") {
                if (data1 > 9007199254740991 || isNaN(data1))
                  return validate293.errors = [{ instancePath: instancePath + "/uploaded", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data1 < 0 || isNaN(data1))
                  return validate293.errors = [{ instancePath: instancePath + "/uploaded", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs5 === errors;
            } else
              var valid0 = !0;
            if (valid0) {
              if (data.served !== void 0) {
                let data2 = data.served, _errs8 = errors, _errs9 = errors;
                if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                  return validate293.errors = [{ instancePath: instancePath + "/served", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                if (errors === _errs9 && typeof data2 == "number") {
                  if (data2 > 9007199254740991 || isNaN(data2))
                    return validate293.errors = [{ instancePath: instancePath + "/served", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                  if (data2 < 0 || isNaN(data2))
                    return validate293.errors = [{ instancePath: instancePath + "/served", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                }
                var valid0 = _errs8 === errors;
              } else
                var valid0 = !0;
              if (valid0) {
                if (data.threadCpuSeconds !== void 0) {
                  let _errs11 = errors;
                  if (typeof data.threadCpuSeconds != "number")
                    return validate293.errors = [{ instancePath: instancePath + "/threadCpuSeconds", schemaPath: "#/properties/threadCpuSeconds/type", keyword: "type", params: { type: "number" } }], !1;
                  var valid0 = _errs11 === errors;
                } else
                  var valid0 = !0;
                if (valid0) {
                  if (data.readerMs !== void 0) {
                    let _errs13 = errors;
                    if (typeof data.readerMs != "number")
                      return validate293.errors = [{ instancePath: instancePath + "/readerMs", schemaPath: "#/properties/readerMs/type", keyword: "type", params: { type: "number" } }], !1;
                    var valid0 = _errs13 === errors;
                  } else
                    var valid0 = !0;
                  if (valid0) {
                    if (data.readerReads !== void 0) {
                      let data5 = data.readerReads, _errs15 = errors, _errs16 = errors;
                      if (!(typeof data5 == "number" && !(data5 % 1) && !isNaN(data5)))
                        return validate293.errors = [{ instancePath: instancePath + "/readerReads", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                      if (errors === _errs16 && typeof data5 == "number") {
                        if (data5 > 9007199254740991 || isNaN(data5))
                          return validate293.errors = [{ instancePath: instancePath + "/readerReads", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                        if (data5 < 0 || isNaN(data5))
                          return validate293.errors = [{ instancePath: instancePath + "/readerReads", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                      }
                      var valid0 = _errs15 === errors;
                    } else
                      var valid0 = !0;
                    if (valid0) {
                      if (data.loopP99Ms !== void 0) {
                        let data6 = data.loopP99Ms, _errs18 = errors;
                        if (typeof data6 != "number" && data6 !== null)
                          return validate293.errors = [{ instancePath: instancePath + "/loopP99Ms", schemaPath: "#/properties/loopP99Ms/type", keyword: "type", params: { type: schema301.properties.loopP99Ms.type } }], !1;
                        var valid0 = _errs18 === errors;
                      } else
                        var valid0 = !0;
                      if (valid0) {
                        if (data.loopMaxMs !== void 0) {
                          let data7 = data.loopMaxMs, _errs20 = errors;
                          if (typeof data7 != "number" && data7 !== null)
                            return validate293.errors = [{ instancePath: instancePath + "/loopMaxMs", schemaPath: "#/properties/loopMaxMs/type", keyword: "type", params: { type: schema301.properties.loopMaxMs.type } }], !1;
                          var valid0 = _errs20 === errors;
                        } else
                          var valid0 = !0;
                        if (valid0)
                          if (data.selection !== void 0) {
                            let data8 = data.selection, _errs22 = errors;
                            if (errors === _errs22)
                              if (data8 && typeof data8 == "object" && !Array.isArray(data8)) {
                                let missing1;
                                if (data8.ms === void 0 && (missing1 = "ms") || data8.heldBackMs === void 0 && (missing1 = "heldBackMs") || data8.freeBytes === void 0 && (missing1 = "freeBytes") || data8.freeMs === void 0 && (missing1 = "freeMs"))
                                  return validate293.errors = [{ instancePath: instancePath + "/selection", schemaPath: "#/properties/selection/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                                {
                                  let _errs24 = errors;
                                  for (let key1 in data8)
                                    if (!(key1 === "ms" || key1 === "heldBackMs" || key1 === "freeBytes" || key1 === "freeMs")) {
                                      return validate293.errors = [{ instancePath: instancePath + "/selection", schemaPath: "#/properties/selection/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                                      break;
                                    }
                                  if (_errs24 === errors) {
                                    if (data8.ms !== void 0) {
                                      let _errs25 = errors;
                                      if (typeof data8.ms != "number")
                                        return validate293.errors = [{ instancePath: instancePath + "/selection/ms", schemaPath: "#/properties/selection/properties/ms/type", keyword: "type", params: { type: "number" } }], !1;
                                      var valid5 = _errs25 === errors;
                                    } else
                                      var valid5 = !0;
                                    if (valid5) {
                                      if (data8.heldBackMs !== void 0) {
                                        let _errs27 = errors;
                                        if (typeof data8.heldBackMs != "number")
                                          return validate293.errors = [{ instancePath: instancePath + "/selection/heldBackMs", schemaPath: "#/properties/selection/properties/heldBackMs/type", keyword: "type", params: { type: "number" } }], !1;
                                        var valid5 = _errs27 === errors;
                                      } else
                                        var valid5 = !0;
                                      if (valid5) {
                                        if (data8.freeBytes !== void 0) {
                                          let _errs29 = errors;
                                          if (typeof data8.freeBytes != "number")
                                            return validate293.errors = [{ instancePath: instancePath + "/selection/freeBytes", schemaPath: "#/properties/selection/properties/freeBytes/type", keyword: "type", params: { type: "number" } }], !1;
                                          var valid5 = _errs29 === errors;
                                        } else
                                          var valid5 = !0;
                                        if (valid5)
                                          if (data8.freeMs !== void 0) {
                                            let _errs31 = errors;
                                            if (typeof data8.freeMs != "number")
                                              return validate293.errors = [{ instancePath: instancePath + "/selection/freeMs", schemaPath: "#/properties/selection/properties/freeMs/type", keyword: "type", params: { type: "number" } }], !1;
                                            var valid5 = _errs31 === errors;
                                          } else
                                            var valid5 = !0;
                                      }
                                    }
                                  }
                                }
                              } else
                                return validate293.errors = [{ instancePath: instancePath + "/selection", schemaPath: "#/properties/selection/type", keyword: "type", params: { type: "object" } }], !1;
                            var valid0 = _errs22 === errors;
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
      return validate293.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate293.errors = vErrors, errors === 0;
}
function validate292(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate293(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate293.errors : vErrors.concat(validate293.errors), errors = vErrors.length), validate292.errors = vErrors, errors === 0;
}
var check92 = validate295;
var schema307 = { type: "object", additionalProperties: !1, required: ["held"], properties: { held: { type: "array", items: { type: "object", additionalProperties: !1, required: ["infoHash", "progress", "bytes", "wholeFiles"], properties: { infoHash: { type: "string" }, progress: { type: ["number", "null"], description: "null for files whose torrent is gone." }, bytes: { $ref: "#/components/schemas/whole" }, wholeFiles: { type: "array", items: { $ref: "#/components/schemas/whole" } } } } } } };
function validate296(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.held === void 0 && (missing0 = "held"))
        return validate296.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "held") {
            return validate296.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.held !== void 0) {
          let data0 = data.held;
          if (errors === errors)
            if (Array.isArray(data0)) {
              var valid1 = !0;
              let len0 = data0.length;
              for (let i0 = 0; i0 < len0; i0++) {
                let data1 = data0[i0], _errs4 = errors;
                if (errors === _errs4)
                  if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
                    let missing1;
                    if (data1.infoHash === void 0 && (missing1 = "infoHash") || data1.progress === void 0 && (missing1 = "progress") || data1.bytes === void 0 && (missing1 = "bytes") || data1.wholeFiles === void 0 && (missing1 = "wholeFiles"))
                      return validate296.errors = [{ instancePath: instancePath + "/held/" + i0, schemaPath: "#/properties/held/items/required", keyword: "required", params: { missingProperty: missing1 } }], !1;
                    {
                      let _errs6 = errors;
                      for (let key1 in data1)
                        if (!(key1 === "infoHash" || key1 === "progress" || key1 === "bytes" || key1 === "wholeFiles")) {
                          return validate296.errors = [{ instancePath: instancePath + "/held/" + i0, schemaPath: "#/properties/held/items/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key1 } }], !1;
                          break;
                        }
                      if (_errs6 === errors) {
                        if (data1.infoHash !== void 0) {
                          let _errs7 = errors;
                          if (typeof data1.infoHash != "string")
                            return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/infoHash", schemaPath: "#/properties/held/items/properties/infoHash/type", keyword: "type", params: { type: "string" } }], !1;
                          var valid2 = _errs7 === errors;
                        } else
                          var valid2 = !0;
                        if (valid2) {
                          if (data1.progress !== void 0) {
                            let data3 = data1.progress, _errs9 = errors;
                            if (typeof data3 != "number" && data3 !== null)
                              return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/progress", schemaPath: "#/properties/held/items/properties/progress/type", keyword: "type", params: { type: schema307.properties.held.items.properties.progress.type } }], !1;
                            var valid2 = _errs9 === errors;
                          } else
                            var valid2 = !0;
                          if (valid2) {
                            if (data1.bytes !== void 0) {
                              let data4 = data1.bytes, _errs11 = errors, _errs12 = errors;
                              if (!(typeof data4 == "number" && !(data4 % 1) && !isNaN(data4)))
                                return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/bytes", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                              if (errors === _errs12 && typeof data4 == "number") {
                                if (data4 > 9007199254740991 || isNaN(data4))
                                  return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/bytes", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                if (data4 < 0 || isNaN(data4))
                                  return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/bytes", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                              }
                              var valid2 = _errs11 === errors;
                            } else
                              var valid2 = !0;
                            if (valid2)
                              if (data1.wholeFiles !== void 0) {
                                let data5 = data1.wholeFiles, _errs14 = errors;
                                if (errors === _errs14)
                                  if (Array.isArray(data5)) {
                                    var valid4 = !0;
                                    let len1 = data5.length;
                                    for (let i1 = 0; i1 < len1; i1++) {
                                      let data6 = data5[i1], _errs16 = errors, _errs17 = errors;
                                      if (!(typeof data6 == "number" && !(data6 % 1) && !isNaN(data6)))
                                        return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/wholeFiles/" + i1, schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
                                      if (errors === _errs17 && typeof data6 == "number") {
                                        if (data6 > 9007199254740991 || isNaN(data6))
                                          return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/wholeFiles/" + i1, schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                                        if (data6 < 0 || isNaN(data6))
                                          return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/wholeFiles/" + i1, schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
                                      }
                                      var valid4 = _errs16 === errors;
                                      if (!valid4)
                                        break;
                                    }
                                  } else
                                    return validate296.errors = [{ instancePath: instancePath + "/held/" + i0 + "/wholeFiles", schemaPath: "#/properties/held/items/properties/wholeFiles/type", keyword: "type", params: { type: "array" } }], !1;
                                var valid2 = _errs14 === errors;
                              } else
                                var valid2 = !0;
                          }
                        }
                      }
                    }
                  } else
                    return validate296.errors = [{ instancePath: instancePath + "/held/" + i0, schemaPath: "#/properties/held/items/type", keyword: "type", params: { type: "object" } }], !1;
                var valid1 = _errs4 === errors;
                if (!valid1)
                  break;
              }
            } else
              return validate296.errors = [{ instancePath: instancePath + "/held", schemaPath: "#/properties/held/type", keyword: "type", params: { type: "array" } }], !1;
        }
      }
    } else
      return validate296.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate296.errors = vErrors, errors === 0;
}
function validate295(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate296(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate296.errors : vErrors.concat(validate296.errors), errors = vErrors.length), validate295.errors = vErrors, errors === 0;
}
var check93 = validate298;
var schema311 = { description: "true for a map that was only observed.", if: { type: "boolean" }, then: { const: !0 }, else: { type: "object", additionalProperties: !1, required: ["appliedMs", "receivedAt", "repliedAt"], properties: { appliedMs: { type: ["number", "null"], description: "null when there is no torrent to apply it to." }, receivedAt: { type: "number" }, repliedAt: { type: "number" } } } };
function validate298(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0, _errs1 = errors, valid1 = !0, _errs2 = errors;
  if (typeof data != "boolean") {
    let err0 = {};
    vErrors === null ? vErrors = [err0] : vErrors.push(err0), errors++;
  }
  var _valid0 = _errs2 === errors;
  errors = _errs1, vErrors !== null && (_errs1 ? vErrors.length = _errs1 : vErrors = null);
  let ifClause0;
  if (_valid0) {
    let _errs4 = errors;
    if (data !== !0)
      return validate298.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/then/const", keyword: "const", params: { allowedValue: !0 } }], !1;
    var _valid0 = _errs4 === errors;
    valid1 = _valid0, ifClause0 = "then";
  } else {
    let _errs5 = errors;
    if (errors === _errs5)
      if (data && typeof data == "object" && !Array.isArray(data)) {
        let missing0;
        if (data.appliedMs === void 0 && (missing0 = "appliedMs") || data.receivedAt === void 0 && (missing0 = "receivedAt") || data.repliedAt === void 0 && (missing0 = "repliedAt"))
          return validate298.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/else/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
        {
          let _errs7 = errors;
          for (let key0 in data)
            if (!(key0 === "appliedMs" || key0 === "receivedAt" || key0 === "repliedAt")) {
              return validate298.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/else/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
              break;
            }
          if (_errs7 === errors) {
            if (data.appliedMs !== void 0) {
              let data0 = data.appliedMs, _errs8 = errors;
              if (typeof data0 != "number" && data0 !== null)
                return validate298.errors = [{ instancePath: instancePath + "/appliedMs", schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/else/properties/appliedMs/type", keyword: "type", params: { type: schema311.else.properties.appliedMs.type } }], !1;
              var valid2 = _errs8 === errors;
            } else
              var valid2 = !0;
            if (valid2) {
              if (data.receivedAt !== void 0) {
                let _errs10 = errors;
                if (typeof data.receivedAt != "number")
                  return validate298.errors = [{ instancePath: instancePath + "/receivedAt", schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/else/properties/receivedAt/type", keyword: "type", params: { type: "number" } }], !1;
                var valid2 = _errs10 === errors;
              } else
                var valid2 = !0;
              if (valid2)
                if (data.repliedAt !== void 0) {
                  let _errs12 = errors;
                  if (typeof data.repliedAt != "number")
                    return validate298.errors = [{ instancePath: instancePath + "/repliedAt", schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/else/properties/repliedAt/type", keyword: "type", params: { type: "number" } }], !1;
                  var valid2 = _errs12 === errors;
                } else
                  var valid2 = !0;
            }
          }
        }
      } else
        return validate298.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/else/type", keyword: "type", params: { type: "object" } }], !1;
    var _valid0 = _errs5 === errors;
    valid1 = _valid0, ifClause0 = "else";
  }
  if (!valid1) {
    let err1 = { instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/priority-map/if", keyword: "if", params: { failingKeyword: ifClause0 } };
    return vErrors === null ? vErrors = [err1] : vErrors.push(err1), errors++, validate298.errors = vErrors, !1;
  }
  return validate298.errors = vErrors, errors === 0;
}
var check94 = validate299;
function validate299(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate299.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/download-rate/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate299.errors = vErrors, errors === 0);
}
var check95 = validate300;
function validate300(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate300.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/speculative-hold/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate300.errors = vErrors, errors === 0);
}
var check96 = validate301;
function validate301(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate301.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-range/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate301.errors = vErrors, errors === 0);
}
var check97 = validate302;
function validate302(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate302.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/cancel-read/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate302.errors = vErrors, errors === 0);
}
var check98 = validate303;
function validate304(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === 0)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.ranges === void 0 && (missing0 = "ranges"))
        return validate304.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs1 = errors;
        for (let key0 in data)
          if (key0 !== "ranges") {
            return validate304.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs1 === errors && data.ranges !== void 0) {
          let data0 = data.ranges;
          if (errors === errors)
            if (Array.isArray(data0)) {
              var valid1 = !0;
              let len0 = data0.length;
              for (let i0 = 0; i0 < len0; i0++) {
                let _errs4 = errors;
                validate76(data0[i0], { instancePath: instancePath + "/ranges/" + i0, parentData: data0, parentDataProperty: i0, rootData }) || (vErrors = vErrors === null ? validate76.errors : vErrors.concat(validate76.errors), errors = vErrors.length);
                var valid1 = _errs4 === errors;
                if (!valid1)
                  break;
              }
            } else
              return validate304.errors = [{ instancePath: instancePath + "/ranges", schemaPath: "#/properties/ranges/type", keyword: "type", params: { type: "array" } }], !1;
        }
      }
    } else
      return validate304.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }], !1;
  return validate304.errors = vErrors, errors === 0;
}
function validate303(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate304(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate304.errors : vErrors.concat(validate304.errors), errors = vErrors.length), validate303.errors = vErrors, errors === 0;
}
var check99 = validate307;
var schema323 = { type: "object", additionalProperties: !1, required: ["bytes"], properties: { bytes: { type: ["object", "null"], description: "A Uint8Array; null when they are not all held." } } };
function validate307(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.bytes === void 0 && (missing0 = "bytes"))
        return validate307.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (key0 !== "bytes") {
            return validate307.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors && data.bytes !== void 0) {
          let data0 = data.bytes;
          if (!(data0 && typeof data0 == "object" && !Array.isArray(data0)) && data0 !== null)
            return validate307.errors = [{ instancePath: instancePath + "/bytes", schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held/properties/bytes/type", keyword: "type", params: { type: schema323.properties.bytes.type } }], !1;
        }
      }
    } else
      return validate307.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held/type", keyword: "type", params: { type: "object" } }], !1;
  return validate307.errors = vErrors, errors === 0;
}
var check100 = validate308;
var schema325 = { type: "object", additionalProperties: !1, required: ["buffers"], properties: { buffers: { type: ["array", "null"], description: "A Uint8Array for each range; null when they are not all held.", items: { type: "object" } } } };
function validate308(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (errors === errors)
    if (data && typeof data == "object" && !Array.isArray(data)) {
      let missing0;
      if (data.buffers === void 0 && (missing0 = "buffers"))
        return validate308.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held-ranges/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
      {
        let _errs2 = errors;
        for (let key0 in data)
          if (key0 !== "buffers") {
            return validate308.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held-ranges/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
            break;
          }
        if (_errs2 === errors && data.buffers !== void 0) {
          let data0 = data.buffers, _errs3 = errors;
          if (!Array.isArray(data0) && data0 !== null)
            return validate308.errors = [{ instancePath: instancePath + "/buffers", schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held-ranges/properties/buffers/type", keyword: "type", params: { type: schema325.properties.buffers.type } }], !1;
          if (errors === _errs3 && Array.isArray(data0)) {
            var valid2 = !0;
            let len0 = data0.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data1 = data0[i0], _errs5 = errors;
              if (!(data1 && typeof data1 == "object" && !Array.isArray(data1)))
                return validate308.errors = [{ instancePath: instancePath + "/buffers/" + i0, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held-ranges/properties/buffers/items/type", keyword: "type", params: { type: "object" } }], !1;
              var valid2 = _errs5 === errors;
              if (!valid2)
                break;
            }
          }
        }
      }
    } else
      return validate308.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/read-held-ranges/type", keyword: "type", params: { type: "object" } }], !1;
  return validate308.errors = vErrors, errors === 0;
}
var check101 = validate309;
var schema327 = { type: ["object", "null"], description: "null when the file is not whole.", additionalProperties: !1, required: ["token", "path", "length", "name"], properties: { token: { $ref: "#/components/schemas/uuid" }, path: { type: "string" }, length: { $ref: "#/components/schemas/whole" }, name: { type: "string" } } };
function validate310(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  if (!(data && typeof data == "object" && !Array.isArray(data)) && data !== null)
    return validate310.errors = [{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: schema327.type } }], !1;
  if (errors === 0 && data && typeof data == "object" && !Array.isArray(data)) {
    let missing0;
    if (data.token === void 0 && (missing0 = "token") || data.path === void 0 && (missing0 = "path") || data.length === void 0 && (missing0 = "length") || data.name === void 0 && (missing0 = "name"))
      return validate310.errors = [{ instancePath, schemaPath: "#/required", keyword: "required", params: { missingProperty: missing0 } }], !1;
    {
      let _errs1 = errors;
      for (let key0 in data)
        if (!(key0 === "token" || key0 === "path" || key0 === "length" || key0 === "name")) {
          return validate310.errors = [{ instancePath, schemaPath: "#/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: key0 } }], !1;
          break;
        }
      if (_errs1 === errors) {
        if (data.token !== void 0) {
          let data0 = data.token, _errs2 = errors;
          if (errors === errors)
            if (typeof data0 == "string") {
              if (!pattern0.test(data0))
                return validate310.errors = [{ instancePath: instancePath + "/token", schemaPath: "#/components/schemas/uuid/pattern", keyword: "pattern", params: { pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" } }], !1;
            } else
              return validate310.errors = [{ instancePath: instancePath + "/token", schemaPath: "#/components/schemas/uuid/type", keyword: "type", params: { type: "string" } }], !1;
          var valid0 = _errs2 === errors;
        } else
          var valid0 = !0;
        if (valid0) {
          if (data.path !== void 0) {
            let _errs5 = errors;
            if (typeof data.path != "string")
              return validate310.errors = [{ instancePath: instancePath + "/path", schemaPath: "#/properties/path/type", keyword: "type", params: { type: "string" } }], !1;
            var valid0 = _errs5 === errors;
          } else
            var valid0 = !0;
          if (valid0) {
            if (data.length !== void 0) {
              let data2 = data.length, _errs7 = errors, _errs8 = errors;
              if (!(typeof data2 == "number" && !(data2 % 1) && !isNaN(data2)))
                return validate310.errors = [{ instancePath: instancePath + "/length", schemaPath: "#/components/schemas/whole/type", keyword: "type", params: { type: "integer" } }], !1;
              if (errors === _errs8 && typeof data2 == "number") {
                if (data2 > 9007199254740991 || isNaN(data2))
                  return validate310.errors = [{ instancePath: instancePath + "/length", schemaPath: "#/components/schemas/whole/maximum", keyword: "maximum", params: { comparison: "<=", limit: 9007199254740991 } }], !1;
                if (data2 < 0 || isNaN(data2))
                  return validate310.errors = [{ instancePath: instancePath + "/length", schemaPath: "#/components/schemas/whole/minimum", keyword: "minimum", params: { comparison: ">=", limit: 0 } }], !1;
              }
              var valid0 = _errs7 === errors;
            } else
              var valid0 = !0;
            if (valid0)
              if (data.name !== void 0) {
                let _errs10 = errors;
                if (typeof data.name != "string")
                  return validate310.errors = [{ instancePath: instancePath + "/name", schemaPath: "#/properties/name/type", keyword: "type", params: { type: "string" } }], !1;
                var valid0 = _errs10 === errors;
              } else
                var valid0 = !0;
          }
        }
      }
    }
  }
  return validate310.errors = vErrors, errors === 0;
}
function validate309(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return validate310(data, { instancePath, parentData, parentDataProperty, rootData }) || (vErrors = vErrors === null ? validate310.errors : vErrors.concat(validate310.errors), errors = vErrors.length), validate309.errors = vErrors, errors === 0;
}
var check102 = validate312;
function validate312(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate312.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/release-whole-file/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate312.errors = vErrors, errors === 0);
}
var check103 = validate313;
function validate313(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate313.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/spill-allowance/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate313.errors = vErrors, errors === 0);
}
var check104 = validate314;
function validate314(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate314.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/memory-allowance/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate314.errors = vErrors, errors === 0);
}
var check105 = validate315;
function validate315(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate315.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/whole-files-allowance/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate315.errors = vErrors, errors === 0);
}
var check106 = validate316;
function validate316(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return typeof data != "string" ? (validate316.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/cpu-profile/type", keyword: "type", params: { type: "string" } }], !1) : (validate316.errors = vErrors, errors === 0);
}
var check107 = validate317;
function validate317(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null, errors = 0;
  return data !== !0 ? (validate317.errors = [{ instancePath, schemaPath: "contract#/components/schemas/thread.result.answers/properties/destroy-all/const", keyword: "const", params: { allowedValue: !0 } }], !1) : (validate317.errors = vErrors, errors === 0);
}
var EVENTS = { __proto__: null, "thread.add-source": check0, "thread.trace-demand": check1, "thread.trace-checkpoint": check2, "thread.file-stats": check3, "thread.torrent-totals": check4, "thread.held-torrents": check5, "thread.priority-map": check6, "thread.download-rate": check7, "thread.speculative-hold": check8, "thread.read-range": check9, "thread.cancel-read": check10, "thread.held-ranges": check11, "thread.read-held": check12, "thread.read-held-ranges": check13, "thread.acquire-whole-file": check14, "thread.release-whole-file": check15, "thread.spill-allowance": check16, "thread.memory-allowance": check17, "thread.whole-files-allowance": check18, "thread.cpu-profile": check19, "thread.destroy-all": check20, "thread.fragment-done": check21, "thread.result": check22, "thread.error": check23, "thread.fragment": check24, "thread.read-end": check25, "thread.log": check26, "thread.wait-trace": check27, "thread.pieces-changed": check28, "thread.source-forgotten": check29, "thread.file-complete": check30, "thread.holdings-changed": check31, "thread.sync": check32, "cache.get": check33, "cache.set": check34, "cache.close": check35, "cache.result": check36, "TORRENT.FILE_DETAILS_READY": check37, "TORRENT.MAGNET_READY": check38, "WAITING.STEP": check39, "LOADING.SHOW": check40, "LOADING.SET_STATUS": check41, "LOADING.PROCESS_PLAYBACK": check42, "LOADING.PROCESS_MAGNET": check43, "LOADING.FILE_CHOICE_READY": check44, "LOADING.PLAYBACK_READY": check45, "LOADING.FILE_CHOSEN": check46, "LOADING.PLAYBACK_FAILED": check47, "MEDIA_INFO.CHAPTERS": check48, "MEDIA_INFO.SELECTED": check49, "MEDIA_INFO.CONTENTS": check50, "MEDIA_INFO.WANT_FILES": check51, "MEDIA_INFO.SUBTITLE_EVIDENCE": check52, "MEDIA_INFO.FINGERPRINT": check53, "MEDIA_INFO.HASH_IDENTITY": check54, "MEDIA_INFO.CONTAINER": check55, "MEDIA_INFO.CONTAINER_COVER": check56, "MEDIA_INFO.PROBED": check57, "ERROR.SHOW": check58, "PLAYER.BUFFER": check59, "PLAYER.FIRST_FRAME": check60, "PLAYER.FRAME_ENDPOINT": check61, "PLAYER.FRAME_SAMPLE": check62, "PLAYER.PLAY_PERMISSION": check63, "PLAYER.DECLARED_TRACKS": check64, "PLAYER.BUFFER_CEILING": check65, "PLAYER.SELECT_MEDIA_FILE": check66, "PLAYER.READY": check67, "PLAYER.REQUEST_READY": check68, "PLAYER.OPEN_PLAYLIST": check69, "PLAYER.CLOSE_PLAYLIST": check70, "PLAYER.SET_PANEL": check71, "PLAYER.PANEL_CHANGED": check72, "PLAYER.REQUEST_SEEK": check73, "PLAYER.POSITION_CHANGED": check74, "PLAYER.SET_AUDIO_TRACKS": check75, "PLAYER.SELECT_AUDIO_TRACK": check76, "PLAYER.SET_SUBTITLE_TRACKS": check77, "PLAYER.SELECT_SUBTITLE_TRACK": check78, "PLAYER.TOGGLE_SUBTITLES": check79, "PLAYER.SET_SHARE_LINK": check80, "APP.RESET_TO_PICKER": check81, "APP.BACK_TO_PLAYLIST": check82, "APP.RETRY_PLAYBACK": check83, "APP.SIGNAL": check84, "session.gone": check85, "PROXY.MEASURED": check86 }, ANSWERS = { __proto__: null, "add-source": check87, "trace-checkpoint": check88, "trace-demand": check89, "file-stats": check90, "torrent-totals": check91, "held-torrents": check92, "priority-map": check93, "download-rate": check94, "speculative-hold": check95, "read-range": check96, "cancel-read": check97, "held-ranges": check98, "read-held": check99, "read-held-ranges": check100, "acquire-whole-file": check101, "release-whole-file": check102, "spill-allowance": check103, "memory-allowance": check104, "whole-files-allowance": check105, "cpu-profile": check106, "destroy-all": check107 };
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
function validateAnswer(kind, answer) {
  let check = ANSWERS[kind];
  return check ? firstError(check, answer) : { path: "", keyword: "enum" };
}
export {
  validateAnswer,
  validateEvent
};
