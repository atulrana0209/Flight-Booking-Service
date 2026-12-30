const { StatusCodes } = require('http-status-codes');

const AppError = require('../utils/errors/app-error');

class CrudRepository {
    constructor(model) {
        this.model = model;
    }

    async create(data) {
        return this.model.create(data);
    }

    async destroy(id) {
        const response = await this.model.destroy({
            where: { id }
        });
        if(!response) {
            throw new AppError('Not able to find the resource', StatusCodes.NOT_FOUND);
        }
        return response;
    }

    async get(id) {
        const response = await this.model.findByPk(id);
        if(!response) {
            throw new AppError('Not able to find the resource', StatusCodes.NOT_FOUND);
        }
        return response;
    }

    async getAll() {
        return this.model.findAll();
    }

    async update(id, data) {
        return this.model.update(data, {
            where: { id }
        });
    }
}

module.exports = CrudRepository;
