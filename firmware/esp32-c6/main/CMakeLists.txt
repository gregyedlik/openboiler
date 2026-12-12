set(PROTOCOLS "${CMAKE_CURRENT_LIST_DIR}/../../../protocols")
idf_component_register(SRCS "main.c" "${PROTOCOLS}/peltec/main/peltec.c"
  INCLUDE_DIRS "." "${PROTOCOLS}" "${PROTOCOLS}/peltec/main"
  REQUIRES esp_driver_gpio esp_driver_uart esp_event esp_netif esp_timer esp_wifi freertos json mqtt nvs_flash)
