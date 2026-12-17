---
title: Warehouse intake and sorting
sourceRef: sop/warehouse
accessRoles: FLEET_ADMIN,WAREHOUSE_OPERATOR,DISPATCHER
tenant: tricity
---
Every inbound parcel is scanned at intake (INTAKE scan), which moves the shipment to AT_WAREHOUSE. After sorting by destination zone, the SORTED scan marks it READY_FOR_DISPATCH.

LOADED scans happen at the dock once a shipment is assigned to a driver and vehicle. Re-scanning the same barcode is harmless: duplicates are ignored.

Damaged packages are photographed and set aside; do not mark them ready for dispatch.
