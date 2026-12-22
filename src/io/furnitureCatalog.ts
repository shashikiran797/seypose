export interface FurnitureAssetMeta {
  id: string;
  name: string;
  category: string;
  folder: string;
  fileName: string;
  url: string;
  /** True for props designed to be held in a character hand (cups, tools, cutlery, drinks, etc.) */
  holdable: boolean;
}

export const FURNITURE_CATEGORIES: string[] = [
  "Seating",
  "Tables",
  "Beds",
  "Storage",
  "Lighting",
  "Tableware",
  "Cutlery",
  "Drinks",
  "Condiments",
  "Tools",
  "Industrial"
];

export const FURNITURE_CATALOG: FurnitureAssetMeta[] = [
  {
    "id": "01_seating/armchair_jesse",
    "name": "Armchair Jesse",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Armchair_Jesse.glb",
    "url": "/assets/furniture/01_Seating/Armchair_Jesse.glb",
    "holdable": false
  },
  {
    "id": "01_seating/armchair_lucy",
    "name": "Armchair Lucy",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Armchair_Lucy.glb",
    "url": "/assets/furniture/01_Seating/Armchair_Lucy.glb",
    "holdable": false
  },
  {
    "id": "01_seating/chair_bau",
    "name": "Chair Bau",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Chair_Bau.glb",
    "url": "/assets/furniture/01_Seating/Chair_Bau.glb",
    "holdable": false
  },
  {
    "id": "01_seating/chair_flo",
    "name": "Chair Flo",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Chair_Flo.glb",
    "url": "/assets/furniture/01_Seating/Chair_Flo.glb",
    "holdable": false
  },
  {
    "id": "01_seating/chair_jonas",
    "name": "Chair Jonas",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Chair_Jonas.glb",
    "url": "/assets/furniture/01_Seating/Chair_Jonas.glb",
    "holdable": false
  },
  {
    "id": "01_seating/chair_vince",
    "name": "Chair Vince",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Chair_Vince.glb",
    "url": "/assets/furniture/01_Seating/Chair_Vince.glb",
    "holdable": false
  },
  {
    "id": "01_seating/chair_yellow",
    "name": "Chair Yellow",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Chair_Yellow.glb",
    "url": "/assets/furniture/01_Seating/Chair_Yellow.glb",
    "holdable": false
  },
  {
    "id": "01_seating/sofa_jesse",
    "name": "Sofa Jesse",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Sofa_Jesse.glb",
    "url": "/assets/furniture/01_Seating/Sofa_Jesse.glb",
    "holdable": false
  },
  {
    "id": "01_seating/sofa_lucy",
    "name": "Sofa Lucy",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Sofa_Lucy.glb",
    "url": "/assets/furniture/01_Seating/Sofa_Lucy.glb",
    "holdable": false
  },
  {
    "id": "01_seating/sofa_lucy_long",
    "name": "Sofa Lucy Long",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Sofa_Lucy_Long.glb",
    "url": "/assets/furniture/01_Seating/Sofa_Lucy_Long.glb",
    "holdable": false
  },
  {
    "id": "01_seating/sofa_modular_corner",
    "name": "Sofa Modular Corner",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Sofa_Modular_Corner.glb",
    "url": "/assets/furniture/01_Seating/Sofa_Modular_Corner.glb",
    "holdable": false
  },
  {
    "id": "01_seating/sofa_modular_side",
    "name": "Sofa Modular Side",
    "category": "Seating",
    "folder": "01_Seating",
    "fileName": "Sofa_Modular_Side.glb",
    "url": "/assets/furniture/01_Seating/Sofa_Modular_Side.glb",
    "holdable": false
  },
  {
    "id": "02_tables/coffee_table",
    "name": "Coffee Table",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Coffee_Table.glb",
    "url": "/assets/furniture/02_Tables/Coffee_Table.glb",
    "holdable": false
  },
  {
    "id": "02_tables/coffee_table_bau",
    "name": "Coffee Table Bau",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Coffee_Table_Bau.glb",
    "url": "/assets/furniture/02_Tables/Coffee_Table_Bau.glb",
    "holdable": false
  },
  {
    "id": "02_tables/coffee_table_large",
    "name": "Coffee Table Large",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Coffee_Table_Large.glb",
    "url": "/assets/furniture/02_Tables/Coffee_Table_Large.glb",
    "holdable": false
  },
  {
    "id": "02_tables/coffee_table_small",
    "name": "Coffee Table Small",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Coffee_Table_Small.glb",
    "url": "/assets/furniture/02_Tables/Coffee_Table_Small.glb",
    "holdable": false
  },
  {
    "id": "02_tables/side_table_focus",
    "name": "Side Table Focus",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Side_Table_Focus.glb",
    "url": "/assets/furniture/02_Tables/Side_Table_Focus.glb",
    "holdable": false
  },
  {
    "id": "02_tables/table_flo",
    "name": "Table Flo",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Table_Flo.glb",
    "url": "/assets/furniture/02_Tables/Table_Flo.glb",
    "holdable": false
  },
  {
    "id": "02_tables/table_flo_with_drawers",
    "name": "Table Flo With Drawers",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Table_Flo_With_Drawers.glb",
    "url": "/assets/furniture/02_Tables/Table_Flo_With_Drawers.glb",
    "holdable": false
  },
  {
    "id": "02_tables/table_focus",
    "name": "Table Focus",
    "category": "Tables",
    "folder": "02_Tables",
    "fileName": "Table_Focus.glb",
    "url": "/assets/furniture/02_Tables/Table_Focus.glb",
    "holdable": false
  },
  {
    "id": "03_beds/bed_bunker",
    "name": "Bed Bunker",
    "category": "Beds",
    "folder": "03_Beds",
    "fileName": "Bed_Bunker.glb",
    "url": "/assets/furniture/03_Beds/Bed_Bunker.glb",
    "holdable": false
  },
  {
    "id": "03_beds/bed_double",
    "name": "Bed Double",
    "category": "Beds",
    "folder": "03_Beds",
    "fileName": "Bed_Double.glb",
    "url": "/assets/furniture/03_Beds/Bed_Double.glb",
    "holdable": false
  },
  {
    "id": "03_beds/bed_loft",
    "name": "Bed Loft",
    "category": "Beds",
    "folder": "03_Beds",
    "fileName": "Bed_Loft.glb",
    "url": "/assets/furniture/03_Beds/Bed_Loft.glb",
    "holdable": false
  },
  {
    "id": "03_beds/bed_single",
    "name": "Bed Single",
    "category": "Beds",
    "folder": "03_Beds",
    "fileName": "Bed_Single.glb",
    "url": "/assets/furniture/03_Beds/Bed_Single.glb",
    "holdable": false
  },
  {
    "id": "03_beds/bed_single_alt",
    "name": "Bed Single Alt",
    "category": "Beds",
    "folder": "03_Beds",
    "fileName": "Bed_Single_Alt.glb",
    "url": "/assets/furniture/03_Beds/Bed_Single_Alt.glb",
    "holdable": false
  },
  {
    "id": "04_storage/cart_block",
    "name": "Cart Block",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Cart_Block.glb",
    "url": "/assets/furniture/04_Storage/Cart_Block.glb",
    "holdable": false
  },
  {
    "id": "04_storage/dresser_block",
    "name": "Dresser Block",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Dresser_Block.glb",
    "url": "/assets/furniture/04_Storage/Dresser_Block.glb",
    "holdable": false
  },
  {
    "id": "04_storage/locker_medium",
    "name": "Locker Medium",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Locker_Medium.glb",
    "url": "/assets/furniture/04_Storage/Locker_Medium.glb",
    "holdable": false
  },
  {
    "id": "04_storage/locker_small",
    "name": "Locker Small",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Locker_Small.glb",
    "url": "/assets/furniture/04_Storage/Locker_Small.glb",
    "holdable": false
  },
  {
    "id": "04_storage/locker_tall",
    "name": "Locker Tall",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Locker_Tall.glb",
    "url": "/assets/furniture/04_Storage/Locker_Tall.glb",
    "holdable": false
  },
  {
    "id": "04_storage/shelf_cat_medium",
    "name": "Shelf Cat Medium",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Shelf_Cat_Medium.glb",
    "url": "/assets/furniture/04_Storage/Shelf_Cat_Medium.glb",
    "holdable": false
  },
  {
    "id": "04_storage/shelf_cat_small",
    "name": "Shelf Cat Small",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Shelf_Cat_Small.glb",
    "url": "/assets/furniture/04_Storage/Shelf_Cat_Small.glb",
    "holdable": false
  },
  {
    "id": "04_storage/shelf_cat_tall",
    "name": "Shelf Cat Tall",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Shelf_Cat_Tall.glb",
    "url": "/assets/furniture/04_Storage/Shelf_Cat_Tall.glb",
    "holdable": false
  },
  {
    "id": "04_storage/shelf_iris",
    "name": "Shelf Iris",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Shelf_Iris.glb",
    "url": "/assets/furniture/04_Storage/Shelf_Iris.glb",
    "holdable": false
  },
  {
    "id": "04_storage/shelf_iris_modular",
    "name": "Shelf Iris Modular",
    "category": "Storage",
    "folder": "04_Storage",
    "fileName": "Shelf_Iris_Modular.glb",
    "url": "/assets/furniture/04_Storage/Shelf_Iris_Modular.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/ceiling_fan_ella",
    "name": "Ceiling Fan Ella",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Ceiling_Fan_Ella.glb",
    "url": "/assets/furniture/05_Lighting/Ceiling_Fan_Ella.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/ceiling_fan_fancy",
    "name": "Ceiling Fan Fancy",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Ceiling_Fan_Fancy.glb",
    "url": "/assets/furniture/05_Lighting/Ceiling_Fan_Fancy.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/ceiling_lamp_butcher",
    "name": "Ceiling Lamp Butcher",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Ceiling_Lamp_Butcher.glb",
    "url": "/assets/furniture/05_Lighting/Ceiling_Lamp_Butcher.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/ceiling_lamp_sphere",
    "name": "Ceiling Lamp Sphere",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Ceiling_Lamp_Sphere.glb",
    "url": "/assets/furniture/05_Lighting/Ceiling_Lamp_Sphere.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/desk_lamp_fase",
    "name": "Desk Lamp Fase",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Desk_Lamp_Fase.glb",
    "url": "/assets/furniture/05_Lighting/Desk_Lamp_Fase.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/desk_lamp_fermi",
    "name": "Desk Lamp Fermi",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Desk_Lamp_Fermi.glb",
    "url": "/assets/furniture/05_Lighting/Desk_Lamp_Fermi.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/desk_lamp_tube_large",
    "name": "Desk Lamp Tube Large",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Desk_Lamp_Tube_Large.glb",
    "url": "/assets/furniture/05_Lighting/Desk_Lamp_Tube_Large.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/desk_lamp_tube_large_short",
    "name": "Desk Lamp Tube Large Short",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Desk_Lamp_Tube_Large_Short.glb",
    "url": "/assets/furniture/05_Lighting/Desk_Lamp_Tube_Large_Short.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/floor_lamp_cinema",
    "name": "Floor Lamp Cinema",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Floor_Lamp_Cinema.glb",
    "url": "/assets/furniture/05_Lighting/Floor_Lamp_Cinema.glb",
    "holdable": false
  },
  {
    "id": "05_lighting/floor_lamp_studio",
    "name": "Floor Lamp Studio",
    "category": "Lighting",
    "folder": "05_Lighting",
    "fileName": "Floor_Lamp_Studio.glb",
    "url": "/assets/furniture/05_Lighting/Floor_Lamp_Studio.glb",
    "holdable": false
  },
  {
    "id": "06_tableware/bowl",
    "name": "Bowl",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Bowl.glb",
    "url": "/assets/furniture/06_Tableware/Bowl.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/bowl_small",
    "name": "Bowl Small",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Bowl_Small.glb",
    "url": "/assets/furniture/06_Tableware/Bowl_Small.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_afterlife",
    "name": "Cup Afterlife",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Afterlife.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Afterlife.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_artist",
    "name": "Cup Artist",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Artist.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Artist.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_bubble",
    "name": "Cup Bubble",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Bubble.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Bubble.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_classy",
    "name": "Cup Classy",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Classy.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Classy.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_egg_medium",
    "name": "Cup Egg Medium",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Egg_Medium.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Egg_Medium.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_egg_tall",
    "name": "Cup Egg Tall",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Egg_Tall.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Egg_Tall.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_goblet",
    "name": "Cup Goblet",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Goblet.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Goblet.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_homo_medium",
    "name": "Cup Homo Medium",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Homo_Medium.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Homo_Medium.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_homo_small",
    "name": "Cup Homo Small",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Homo_Small.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Homo_Small.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_homo_tall",
    "name": "Cup Homo Tall",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Homo_Tall.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Homo_Tall.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_longneck",
    "name": "Cup Longneck",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Longneck.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Longneck.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/cup_minimal",
    "name": "Cup Minimal",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Cup_Minimal.glb",
    "url": "/assets/furniture/06_Tableware/Cup_Minimal.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/food_tray",
    "name": "Food Tray",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Food_Tray.glb",
    "url": "/assets/furniture/06_Tableware/Food_Tray.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/food_tray_small",
    "name": "Food Tray Small",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Food_Tray_Small.glb",
    "url": "/assets/furniture/06_Tableware/Food_Tray_Small.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/plate",
    "name": "Plate",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Plate.glb",
    "url": "/assets/furniture/06_Tableware/Plate.glb",
    "holdable": true
  },
  {
    "id": "06_tableware/plate_small",
    "name": "Plate Small",
    "category": "Tableware",
    "folder": "06_Tableware",
    "fileName": "Plate_Small.glb",
    "url": "/assets/furniture/06_Tableware/Plate_Small.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/fork",
    "name": "Fork",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Fork.glb",
    "url": "/assets/furniture/07_Cutlery/Fork.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/fork_small",
    "name": "Fork Small",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Fork_Small.glb",
    "url": "/assets/furniture/07_Cutlery/Fork_Small.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_bulk_large",
    "name": "Knife Bulk Large",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Bulk_Large.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Bulk_Large.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_bulk_medium",
    "name": "Knife Bulk Medium",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Bulk_Medium.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Bulk_Medium.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_bulk_small",
    "name": "Knife Bulk Small",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Bulk_Small.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Bulk_Small.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_minimal_large",
    "name": "Knife Minimal Large",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Minimal_Large.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Minimal_Large.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_minimal_medium",
    "name": "Knife Minimal Medium",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Minimal_Medium.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Minimal_Medium.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_minimal_small",
    "name": "Knife Minimal Small",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Minimal_Small.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Minimal_Small.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_set",
    "name": "Knife Set",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Set.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Set.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_sport_large",
    "name": "Knife Sport Large",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Sport_Large.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Sport_Large.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_sport_medium",
    "name": "Knife Sport Medium",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Sport_Medium.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Sport_Medium.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/knife_sport_small",
    "name": "Knife Sport Small",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Knife_Sport_Small.glb",
    "url": "/assets/furniture/07_Cutlery/Knife_Sport_Small.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/spoon",
    "name": "Spoon",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Spoon.glb",
    "url": "/assets/furniture/07_Cutlery/Spoon.glb",
    "holdable": true
  },
  {
    "id": "07_cutlery/spoon_small",
    "name": "Spoon Small",
    "category": "Cutlery",
    "folder": "07_Cutlery",
    "fileName": "Spoon_Small.glb",
    "url": "/assets/furniture/07_Cutlery/Spoon_Small.glb",
    "holdable": true
  },
  {
    "id": "08_drinks/drink_bottle",
    "name": "Drink Bottle",
    "category": "Drinks",
    "folder": "08_Drinks",
    "fileName": "Drink_Bottle.glb",
    "url": "/assets/furniture/08_Drinks/Drink_Bottle.glb",
    "holdable": true
  },
  {
    "id": "08_drinks/drink_can_medium",
    "name": "Drink Can Medium",
    "category": "Drinks",
    "folder": "08_Drinks",
    "fileName": "Drink_Can_Medium.glb",
    "url": "/assets/furniture/08_Drinks/Drink_Can_Medium.glb",
    "holdable": true
  },
  {
    "id": "08_drinks/drink_can_tall",
    "name": "Drink Can Tall",
    "category": "Drinks",
    "folder": "08_Drinks",
    "fileName": "Drink_Can_Tall.glb",
    "url": "/assets/furniture/08_Drinks/Drink_Can_Tall.glb",
    "holdable": true
  },
  {
    "id": "08_drinks/drink_champagne",
    "name": "Drink Champagne",
    "category": "Drinks",
    "folder": "08_Drinks",
    "fileName": "Drink_Champagne.glb",
    "url": "/assets/furniture/08_Drinks/Drink_Champagne.glb",
    "holdable": true
  },
  {
    "id": "08_drinks/drink_cola",
    "name": "Drink Cola",
    "category": "Drinks",
    "folder": "08_Drinks",
    "fileName": "Drink_Cola.glb",
    "url": "/assets/furniture/08_Drinks/Drink_Cola.glb",
    "holdable": true
  },
  {
    "id": "08_drinks/drink_rick",
    "name": "Drink Rick",
    "category": "Drinks",
    "folder": "08_Drinks",
    "fileName": "Drink_Rick.glb",
    "url": "/assets/furniture/08_Drinks/Drink_Rick.glb",
    "holdable": true
  },
  {
    "id": "08_drinks/drink_wine",
    "name": "Drink Wine",
    "category": "Drinks",
    "folder": "08_Drinks",
    "fileName": "Drink_Wine.glb",
    "url": "/assets/furniture/08_Drinks/Drink_Wine.glb",
    "holdable": true
  },
  {
    "id": "09_condiments/ketchup_bottle",
    "name": "Ketchup Bottle",
    "category": "Condiments",
    "folder": "09_Condiments",
    "fileName": "Ketchup_Bottle.glb",
    "url": "/assets/furniture/09_Condiments/Ketchup_Bottle.glb",
    "holdable": true
  },
  {
    "id": "09_condiments/mayonnaise_bottle",
    "name": "Mayonnaise Bottle",
    "category": "Condiments",
    "folder": "09_Condiments",
    "fileName": "Mayonnaise_Bottle.glb",
    "url": "/assets/furniture/09_Condiments/Mayonnaise_Bottle.glb",
    "holdable": true
  },
  {
    "id": "09_condiments/pepper_shaker",
    "name": "Pepper Shaker",
    "category": "Condiments",
    "folder": "09_Condiments",
    "fileName": "Pepper_Shaker.glb",
    "url": "/assets/furniture/09_Condiments/Pepper_Shaker.glb",
    "holdable": true
  },
  {
    "id": "09_condiments/salt_shaker",
    "name": "Salt Shaker",
    "category": "Condiments",
    "folder": "09_Condiments",
    "fileName": "Salt_Shaker.glb",
    "url": "/assets/furniture/09_Condiments/Salt_Shaker.glb",
    "holdable": true
  },
  {
    "id": "10_tools/axe_long",
    "name": "Axe Long",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Axe_Long.glb",
    "url": "/assets/furniture/10_Tools/Axe_Long.glb",
    "holdable": true
  },
  {
    "id": "10_tools/axe_medium",
    "name": "Axe Medium",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Axe_Medium.glb",
    "url": "/assets/furniture/10_Tools/Axe_Medium.glb",
    "holdable": true
  },
  {
    "id": "10_tools/axe_short",
    "name": "Axe Short",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Axe_Short.glb",
    "url": "/assets/furniture/10_Tools/Axe_Short.glb",
    "holdable": true
  },
  {
    "id": "10_tools/hammer_bulk",
    "name": "Hammer Bulk",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Hammer_Bulk.glb",
    "url": "/assets/furniture/10_Tools/Hammer_Bulk.glb",
    "holdable": true
  },
  {
    "id": "10_tools/hammer_classic",
    "name": "Hammer Classic",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Hammer_Classic.glb",
    "url": "/assets/furniture/10_Tools/Hammer_Classic.glb",
    "holdable": true
  },
  {
    "id": "10_tools/hammer_fine",
    "name": "Hammer Fine",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Hammer_Fine.glb",
    "url": "/assets/furniture/10_Tools/Hammer_Fine.glb",
    "holdable": true
  },
  {
    "id": "10_tools/shovel_long",
    "name": "Shovel Long",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Shovel_Long.glb",
    "url": "/assets/furniture/10_Tools/Shovel_Long.glb",
    "holdable": true
  },
  {
    "id": "10_tools/shovel_medium",
    "name": "Shovel Medium",
    "category": "Tools",
    "folder": "10_Tools",
    "fileName": "Shovel_Medium.glb",
    "url": "/assets/furniture/10_Tools/Shovel_Medium.glb",
    "holdable": true
  },
  {
    "id": "11_industrial/barrel_cat",
    "name": "Barrel Cat",
    "category": "Industrial",
    "folder": "11_Industrial",
    "fileName": "Barrel_Cat.glb",
    "url": "/assets/furniture/11_Industrial/Barrel_Cat.glb",
    "holdable": false
  },
  {
    "id": "11_industrial/barrel_cat_closed",
    "name": "Barrel Cat Closed",
    "category": "Industrial",
    "folder": "11_Industrial",
    "fileName": "Barrel_Cat_Closed.glb",
    "url": "/assets/furniture/11_Industrial/Barrel_Cat_Closed.glb",
    "holdable": false
  },
  {
    "id": "11_industrial/barrel_yellow",
    "name": "Barrel Yellow",
    "category": "Industrial",
    "folder": "11_Industrial",
    "fileName": "Barrel_Yellow.glb",
    "url": "/assets/furniture/11_Industrial/Barrel_Yellow.glb",
    "holdable": false
  },
  {
    "id": "11_industrial/barrel_yellow_closed",
    "name": "Barrel Yellow Closed",
    "category": "Industrial",
    "folder": "11_Industrial",
    "fileName": "Barrel_Yellow_Closed.glb",
    "url": "/assets/furniture/11_Industrial/Barrel_Yellow_Closed.glb",
    "holdable": false
  },
  {
    "id": "11_industrial/fire_extinguisher_small",
    "name": "Fire Extinguisher Small",
    "category": "Industrial",
    "folder": "11_Industrial",
    "fileName": "Fire_Extinguisher_Small.glb",
    "url": "/assets/furniture/11_Industrial/Fire_Extinguisher_Small.glb",
    "holdable": true
  },
  {
    "id": "11_industrial/fire_extinguisher_tall",
    "name": "Fire Extinguisher Tall",
    "category": "Industrial",
    "folder": "11_Industrial",
    "fileName": "Fire_Extinguisher_Tall.glb",
    "url": "/assets/furniture/11_Industrial/Fire_Extinguisher_Tall.glb",
    "holdable": true
  }
];
